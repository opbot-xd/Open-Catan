import { TERRAIN_TO_RESOURCE } from '../../board/config.js';
import type { ActionRngContext, GameAction, GameEvent, GameState, ResourceCounts } from '../../types.js';
import type { ActionResult } from '../helpers.js';
import { getLegalRoadEdges, getLegalSettlementVertices } from '../queries.js';

export function handleOrderRoll(
  state: GameState,
  playerId: string,
  action: GameAction,
  rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  const orderRoll = state.orderRoll!;
  if (action.type !== 'rollDice') {
    return { error: 'Roll the dice to decide turn order.' };
  }
  const rolled = rngCtx.rollDice
    ? rngCtx.rollDice()
    : { d1: 3, d2: 4, seed: `order-${orderRoll.round}-${playerId}`, rollId: `or-${state.stateVersion}` };
  const total = rolled.d1 + rolled.d2;
  const rollInfo = {
    rollId: rolled.rollId,
    seed: rolled.seed,
    d1: rolled.d1,
    d2: rolled.d2,
    total,
    rollerId: playerId,
  };
  const currentRound = orderRoll.round;
  state.lastRoll = rollInfo;
  orderRoll.rolls[playerId] = { d1: rolled.d1, d2: rolled.d2, total };
  orderRoll.rollerIndex++;

  if (orderRoll.rollerIndex < orderRoll.contenders.length) {
    events.push({
      type: 'orderDiceRolled',
      playerId,
      round: currentRound,
      roll: rollInfo,
    });
  } else {
    const contenders = orderRoll.contenders;
    let maxTotal = -1;
    for (const id of contenders) {
      const r = orderRoll.rolls[id];
      if (r && r.total > maxTotal) maxTotal = r.total;
    }
    const winners = contenders.filter((id) => orderRoll.rolls[id]?.total === maxTotal);

    if (winners.length > 1) {
      state.orderRoll = {
        round: currentRound + 1,
        contenders: winners,
        rollerIndex: 0,
        rolls: {},
        lastTiedTotal: maxTotal,
      };
      events.push({
        type: 'orderDiceRolled',
        playerId,
        round: currentRound,
        roll: rollInfo,
        tieBreakerContenders: winners.slice(),
      });
    } else {
      const winnerId = winners[0] ?? state.turnOrder[0];
      const idx = state.turnOrder.indexOf(winnerId);
      const rotated =
        idx >= 0
          ? [...state.turnOrder.slice(idx), ...state.turnOrder.slice(0, idx)]
          : state.turnOrder.slice();
      state.turnOrder = rotated;
      state.orderRoll = null;
      state.phase = 'setup';
      state.setup = {
        round: 1,
        step: 'settlement',
        orderIndex: 0,
        lastSettlementVertexId: null,
      };
      events.push({
        type: 'orderDiceRolled',
        playerId,
        round: currentRound,
        roll: rollInfo,
        winnerId,
        winningTotal: maxTotal,
        finalTurnOrder: rotated.slice(),
      });
    }
  }
  state.stateVersion++;
  return { state, events };
}

export function handleSetupAction(
  state: GameState,
  playerId: string,
  action: GameAction,
  events: GameEvent[],
): ActionResult {
  const setup = state.setup!;
  const player = state.players[playerId];

  if (action.type === 'placeSetupSettlement') {
    if (setup.step !== 'settlement') return { error: 'Place your setup road next.' };
    const legal = getLegalSettlementVertices(state, playerId, true);
    if (!legal.includes(action.vertexId)) {
      return { error: 'Illegal settlement placement (distance rule or occupied).' };
    }
    player.pieces.settlements.push(action.vertexId);
    setup.step = 'road';
    setup.lastSettlementVertexId = action.vertexId;

    let granted: Partial<ResourceCounts> | undefined;
    if (setup.round === 2) {
      granted = {};
      for (const hId of state.board.vertexToHexes[action.vertexId] ?? []) {
        const hex = state.board.hexes[hId];
        const res = TERRAIN_TO_RESOURCE[hex.terrain];
        if (res && state.bank[res] > 0) {
          state.bank[res]--;
          player.resources[res]++;
          granted[res] = (granted[res] ?? 0) + 1;
          state.stats.resourcesProduced[playerId][res]++;
        }
      }
    }
    events.push({
      type: 'setupSettlementPlaced',
      playerId,
      vertexId: action.vertexId,
      granted,
    });
    state.stateVersion++;
    return { state, events };
  }

  if (action.type === 'placeSetupRoad') {
    if (setup.step !== 'road') return { error: 'Place your setup settlement first.' };
    const legal = getLegalRoadEdges(state, playerId, setup.lastSettlementVertexId);
    if (!legal.includes(action.edgeId)) {
      return { error: 'Setup road must connect to the settlement you just placed.' };
    }
    player.pieces.roads.push(action.edgeId);
    events.push({ type: 'setupRoadPlaced', playerId, edgeId: action.edgeId });

    // Advance snake draft
    if (setup.round === 1) {
      if (setup.orderIndex < state.turnOrder.length - 1) {
        setup.orderIndex++;
        setup.step = 'settlement';
        setup.lastSettlementVertexId = null;
      } else {
        setup.round = 2;
        setup.step = 'settlement';
        setup.lastSettlementVertexId = null;
      }
    } else {
      if (setup.orderIndex > 0) {
        setup.orderIndex--;
        setup.step = 'settlement';
        setup.lastSettlementVertexId = null;
      } else {
        // Setup finished! Last player in reverse pass (turnOrder[0]) takes the first normal turn
        state.setup = null;
        state.phase = 'roll';
        state.turnIndex = 0;
        state.turnNumber = 1;
        state.stats.totalTurns = 1;
        events.push({ type: 'turnStarted', playerId: state.turnOrder[0], turnNumber: 1 });
      }
    }
    state.stateVersion++;
    return { state, events };
  }

  return { error: 'Complete setup placement first.' };
}
