import { BUILDING_COSTS, PIECE_LIMITS } from '../../board/config.js';
import type {
  ActionRngContext,
  DevCardInstance,
  GameAction,
  GameEvent,
  GameState,
} from '../../types.js';
import {
  advanceTurn,
  checkWinnerOnOwnTurn,
  payResources,
  pruneUnaffordableOffers,
  syncLongestRoad,
  type ActionResult,
} from '../helpers.js';
import {
  getLegalRoadEdges,
  getLegalSettlementVertices,
  hasResources,
} from '../queries.js';

export function handlePlaceFreeRoad(
  state: GameState,
  playerId: string,
  action: GameAction,
  events: GameEvent[],
): ActionResult {
  if (action.type !== 'placeFreeRoad') {
    return { error: 'Finish placing your free roads from Road Building.' };
  }
  const legal = getLegalRoadEdges(state, playerId);
  if (!legal.includes(action.edgeId)) {
    return { error: 'Illegal road placement.' };
  }
  state.players[playerId].pieces.roads.push(action.edgeId);
  state.roadBuildingRemaining--;
  events.push({ type: 'roadBuilt', playerId, edgeId: action.edgeId, free: true });
  syncLongestRoad(state, events);

  const remainingLegal = getLegalRoadEdges(state, playerId);
  if (state.roadBuildingRemaining <= 0 || remainingLegal.length === 0) {
    state.roadBuildingRemaining = 0;
    state.phase = state.returnPhase ?? 'main';
    state.returnPhase = null;
    if (state.phase === 'main') checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handleBuildRoad(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'buildRoad' }>,
  isMain: boolean,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (player.pieces.roads.length >= PIECE_LIMITS.roads) {
    return { error: 'No roads left in your supply.' };
  }
  if (!hasResources(player.resources, BUILDING_COSTS.road)) {
    return { error: 'Need 1 Lumber and 1 Brick to build a road.' };
  }
  const legal = getLegalRoadEdges(state, playerId);
  if (!legal.includes(action.edgeId)) {
    return { error: 'Road must connect to your road or building (not blocked by opponent).' };
  }
  payResources(player, state.bank, BUILDING_COSTS.road);
  player.pieces.roads.push(action.edgeId);
  events.push({ type: 'roadBuilt', playerId, edgeId: action.edgeId });
  syncLongestRoad(state, events);
  if (isMain) {
    pruneUnaffordableOffers(state, events);
    checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handleBuildSettlement(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'buildSettlement' }>,
  isMain: boolean,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (player.pieces.settlements.length >= PIECE_LIMITS.settlements) {
    return { error: 'No settlements left in your supply.' };
  }
  if (!hasResources(player.resources, BUILDING_COSTS.settlement)) {
    return { error: 'Need 1 Lumber, 1 Brick, 1 Wool, and 1 Grain to build a settlement.' };
  }
  const legal = getLegalSettlementVertices(state, playerId, false);
  if (!legal.includes(action.vertexId)) {
    return { error: 'Illegal settlement location (distance rule or not connected to your road).' };
  }
  payResources(player, state.bank, BUILDING_COSTS.settlement);
  player.pieces.settlements.push(action.vertexId);
  events.push({ type: 'settlementBuilt', playerId, vertexId: action.vertexId });
  // Building on an opponent's road can break their Longest Road
  syncLongestRoad(state, events);
  if (isMain) {
    pruneUnaffordableOffers(state, events);
    checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handleBuildCity(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'buildCity' }>,
  isMain: boolean,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (player.pieces.cities.length >= PIECE_LIMITS.cities) {
    return { error: 'No cities left in your supply.' };
  }
  if (!hasResources(player.resources, BUILDING_COSTS.city)) {
    return { error: 'Need 3 Ore and 2 Grain to upgrade to a city.' };
  }
  const sIdx = player.pieces.settlements.indexOf(action.vertexId);
  if (sIdx === -1) {
    return { error: 'Must upgrade one of your own existing settlements.' };
  }
  payResources(player, state.bank, BUILDING_COSTS.city);
  player.pieces.settlements.splice(sIdx, 1);
  player.pieces.cities.push(action.vertexId);
  events.push({ type: 'cityBuilt', playerId, vertexId: action.vertexId });
  if (isMain) {
    pruneUnaffordableOffers(state, events);
    checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handleBuyDevCard(
  state: GameState,
  playerId: string,
  isMain: boolean,
  rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (state.devDeck.length === 0) {
    return { error: 'The development card deck is empty.' };
  }
  if (!hasResources(player.resources, BUILDING_COSTS.devCard)) {
    return { error: 'Need 1 Ore, 1 Wool, and 1 Grain to buy a development card.' };
  }
  payResources(player, state.bank, BUILDING_COSTS.devCard);
  const cardType = state.devDeck.shift()!;
  const cardId = rngCtx.nextId
    ? rngCtx.nextId()
    : `dc_${state.stateVersion}_${player.devCards.length}`;
  const card: DevCardInstance = {
    id: cardId,
    type: cardType,
    boughtTurn: state.turnNumber,
  };
  player.devCards.push(card);
  events.push({ type: 'devCardBought', playerId, card });
  if (isMain) {
    pruneUnaffordableOffers(state, events);
    checkWinnerOnOwnTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handleEndTurn(
  state: GameState,
  playerId: string,
  isMain: boolean,
  events: GameEvent[],
): ActionResult {
  if (!isMain) return { error: 'Can only end turn during main phase.' };
  // Cancel open trade offers at end of turn
  for (const offer of state.tradeOffers) {
    events.push({ type: 'tradeCancelled', offerId: offer.id });
  }
  state.tradeOffers = [];

  if (state.settings.sbpEnabled && state.turnOrder.length >= 4) {
    const pairedPlayerId =
      state.turnOrder[(state.turnIndex + 3) % state.turnOrder.length];
    const queue = [pairedPlayerId];
    state.phase = 'sbp';
    state.sbpOwnerId = playerId;
    state.sbpQueue = queue;
    state.sbpIndex = 0;
    if (pairedPlayerId && state.players[pairedPlayerId]) {
      state.players[pairedPlayerId].playedDevThisTurn = false;
    }
    events.push({ type: 'sbpStarted', ownerId: playerId, queue: queue.slice() });
    events.push({ type: 'sbpAdvanced', playerId: pairedPlayerId ?? null });
  } else {
    advanceTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}

export function handlePassSbp(
  state: GameState,
  isSbp: boolean,
  events: GameEvent[],
): ActionResult {
  if (!isSbp) return { error: 'Not in Special Building Phase.' };
  state.sbpIndex++;
  if (state.sbpIndex < state.sbpQueue.length) {
    const nextSbpId = state.sbpQueue[state.sbpIndex];
    if (nextSbpId && state.players[nextSbpId]) {
      state.players[nextSbpId].playedDevThisTurn = false;
    }
    events.push({ type: 'sbpAdvanced', playerId: nextSbpId });
  } else {
    events.push({ type: 'sbpAdvanced', playerId: null });
    advanceTurn(state, events);
  }
  state.stateVersion++;
  return { state, events };
}
