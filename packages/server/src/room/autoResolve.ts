import crypto from 'node:crypto';
import {
  applyAction,
  getActivePlayerId,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  type GameEvent,
  type GameState,
} from '@catan/shared';
import { buildRandomDiscardSelection, makeCryptoRng } from './rng.js';

export function autoDiscardPlayer(
  state: GameState,
  playerId: string,
): { state: GameState; events: GameEvent[] } | null {
  const req = state.discardRequired[playerId];
  const player = state.players[playerId];
  if (!req || !player) return null;

  const chosen = buildRandomDiscardSelection(player, req);
  const res = applyAction(state, playerId, { type: 'discardCards', resources: chosen });
  return 'state' in res ? res : null;
}

function resolveAllPendingDiscards(
  curState: GameState,
  allEvents: GameEvent[],
): GameState {
  let nextState = curState;
  for (const pId of Object.keys(nextState.discardRequired)) {
    const discarded = autoDiscardPlayer(nextState, pId);
    if (discarded) {
      nextState = discarded.state;
      allEvents.push(...discarded.events);
    }
  }
  return nextState;
}

export function autoResolveTurn(
  initialState: GameState,
  activeId: string,
): { state: GameState; events: GameEvent[] } {
  let state = initialState;
  const allEvents: GameEvent[] = [];
  const rng = makeCryptoRng();

  if (state.phase === 'order_roll') {
    const r = applyAction(state, activeId, { type: 'rollDice' }, rng);
    if ('state' in r) {
      state = r.state;
      allEvents.push(...r.events);
    }
    return { state, events: allEvents };
  }

  if (state.phase === 'setup' && state.setup) {
    if (state.setup.step === 'settlement') {
      const verts = getLegalSettlementVertices(state, activeId, true);
      if (verts.length > 0) {
        const v = verts[crypto.randomInt(verts.length)];
        const r = applyAction(state, activeId, { type: 'placeSetupSettlement', vertexId: v });
        if ('state' in r) {
          state = r.state;
          allEvents.push(...r.events);
        }
      }
    }
    if (state.phase === 'setup' && state.setup?.step === 'road') {
      const edges = getLegalRoadEdges(
        state,
        activeId,
        state.setup.lastSettlementVertexId,
      );
      if (edges.length > 0) {
        const e = edges[crypto.randomInt(edges.length)];
        const r = applyAction(state, activeId, { type: 'placeSetupRoad', edgeId: e });
        if ('state' in r) {
          state = r.state;
          allEvents.push(...r.events);
        }
      }
    }
    return { state, events: allEvents };
  }

  if (state.phase === 'discard') {
    state = resolveAllPendingDiscards(state, allEvents);
  }

  if (state.phase === 'roll') {
    const r = applyAction(state, activeId, { type: 'rollDice' }, rng);
    if ('state' in r) {
      state = r.state;
      allEvents.push(...r.events);
    }
    if (state.phase === 'discard') {
      state = resolveAllPendingDiscards(state, allEvents);
    }
  }

  if (state.phase === 'robber_move') {
    const hexChoices = state.board.hexOrder.filter((id) => id !== state.robberHexId);
    const targetHex = hexChoices[crypto.randomInt(hexChoices.length)];
    const r = applyAction(state, activeId, { type: 'moveRobber', hexId: targetHex });
    if ('state' in r) {
      state = r.state;
      allEvents.push(...r.events);
    }
  }

  if (state.phase === 'robber_steal' && state.robberCandidates.length > 0) {
    const victimId =
      state.robberCandidates[crypto.randomInt(state.robberCandidates.length)];
    const r = applyAction(state, activeId, { type: 'stealCard', victimId }, rng);
    if ('state' in r) {
      state = r.state;
      allEvents.push(...r.events);
    }
  }

  if (state.phase === 'road_building') {
    while (state.phase === 'road_building') {
      const edges = getLegalRoadEdges(state, activeId);
      if (edges.length === 0) break;
      const e = edges[crypto.randomInt(edges.length)];
      const r = applyAction(state, activeId, { type: 'placeFreeRoad', edgeId: e });
      if (!('state' in r)) break;
      state = r.state;
      allEvents.push(...r.events);
    }
  }

  if (state.phase === 'main') {
    const r = applyAction(state, activeId, { type: 'endTurn' });
    if ('state' in r) {
      state = r.state;
      allEvents.push(...r.events);
    }
  } else if (state.phase === 'sbp') {
    const sbpId = getActivePlayerId(state);
    if (sbpId) {
      const r = applyAction(state, sbpId, { type: 'passSbp' });
      if ('state' in r) {
        state = r.state;
        allEvents.push(...r.events);
      }
    }
  }

  return { state, events: allEvents };
}
