import { RESOURCES } from '../../board/config.js';
import type { ActionRngContext, GameAction, GameEvent, GameState, Resource } from '../../types.js';
import { checkWinnerOnOwnTurn, type ActionResult } from '../helpers.js';
import { getAllOccupiedVertices, sumResources } from '../queries.js';

export function handleDiscardCards(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'discardCards' }>,
  events: GameEvent[],
): ActionResult {
  if (state.phase !== 'discard') return { error: 'Not in discard phase.' };
  const required = state.discardRequired[playerId];
  if (!required) return { error: 'You do not need to discard.' };
  const player = state.players[playerId];

  let total = 0;
  for (const r of RESOURCES) {
    const amt = action.resources[r] ?? 0;
    if (!Number.isInteger(amt) || amt < 0) return { error: 'Invalid discard quantity.' };
    if (amt > player.resources[r]) return { error: `Not enough ${r} to discard.` };
    total += amt;
  }
  if (total !== required) return { error: `Must discard exactly ${required} cards.` };

  for (const r of RESOURCES) {
    const amt = action.resources[r] ?? 0;
    if (amt > 0) {
      player.resources[r] -= amt;
      state.bank[r] += amt;
    }
  }
  delete state.discardRequired[playerId];
  events.push({
    type: 'cardsDiscarded',
    playerId,
    count: required,
    resources: { ...action.resources },
  });

  if (Object.keys(state.discardRequired).length === 0) {
    state.phase = 'robber_move';
  }
  state.stateVersion++;
  return { state, events };
}

export function handleMoveRobber(
  state: GameState,
  playerId: string,
  action: GameAction,
  events: GameEvent[],
): ActionResult {
  if (action.type !== 'moveRobber') return { error: 'You must move the robber.' };
  if (!state.board.hexes[action.hexId]) return { error: 'Invalid hex.' };
  if (action.hexId === state.robberHexId) {
    return { error: 'Robber must be moved to a different hex.' };
  }
  state.robberHexId = action.hexId;

  const occupiedVerts = getAllOccupiedVertices(state);
  const candidateSet = new Set<string>();
  for (const vId of state.board.hexToVertices[action.hexId] ?? []) {
    const occ = occupiedVerts.get(vId);
    if (occ && occ.playerId !== playerId) {
      if (sumResources(state.players[occ.playerId].resources) > 0) {
        candidateSet.add(occ.playerId);
      }
    }
  }
  const candidates = Array.from(candidateSet);
  state.robberCandidates = candidates;
  events.push({ type: 'robberMoved', playerId, hexId: action.hexId, candidates });

  if (candidates.length === 0) {
    state.phase = state.returnPhase ?? 'main';
    state.returnPhase = null;
    if (state.phase === 'main') checkWinnerOnOwnTurn(state, events);
  } else {
    state.phase = 'robber_steal';
  }
  state.stateVersion++;
  return { state, events };
}

export function handleStealCard(
  state: GameState,
  playerId: string,
  action: GameAction,
  rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  if (action.type !== 'stealCard') return { error: 'Pick a player to steal from.' };
  if (!state.robberCandidates.includes(action.victimId)) {
    return { error: 'Invalid steal target.' };
  }
  const player = state.players[playerId];
  const victim = state.players[action.victimId];
  const pool: Resource[] = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < victim.resources[r]; i++) pool.push(r);
  }
  if (pool.length === 0) return { error: 'Target player has no cards.' };
  const idx = rngCtx.pickIndex ? rngCtx.pickIndex(pool.length) % pool.length : 0;
  const stolen = pool[idx];
  victim.resources[stolen]--;
  player.resources[stolen]++;
  state.stats.robberHits[playerId] = (state.stats.robberHits[playerId] ?? 0) + 1;
  state.robberCandidates = [];
  events.push({ type: 'cardStolen', thiefId: playerId, victimId: victim.id, resource: stolen });

  state.phase = state.returnPhase ?? 'main';
  state.returnPhase = null;
  if (state.phase === 'main') {
    checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}
