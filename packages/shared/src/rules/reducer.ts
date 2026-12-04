import {
  BANK_INITIAL_COUNT,
  BUILDING_COSTS,
  DEV_DECK_COMPOSITION,
  PIECE_LIMITS,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { generateBoard } from '../board/generator.js';
import { createRng, shuffle } from '../rng.js';
import type {
  ActionRngContext,
  BoardData,
  DevCardInstance,
  DevCardType,
  GameAction,
  GameEvent,
  GameState,
  LobbySettings,
  PlayedDevCardCounts,
  PlayerColor,
  PlayerState,
  Resource,
  ResourceCounts,
  TradeOffer,
} from '../types.js';
import { updateLongestRoad } from './longestRoad.js';

export function emptyResourceCounts(): ResourceCounts {
  return { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
}

export function emptyPlayedDevCards(): PlayedDevCardCounts {
  return { knight: 0, roadBuilding: 0, yearOfPlenty: 0, monopoly: 0 };
}

export function fullBankCounts(): ResourceCounts {
  return {
    lumber: BANK_INITIAL_COUNT,
    brick: BANK_INITIAL_COUNT,
    wool: BANK_INITIAL_COUNT,
    grain: BANK_INITIAL_COUNT,
    ore: BANK_INITIAL_COUNT,
  };
}

export function sumResources(counts: Partial<ResourceCounts>): number {
  let total = 0;
  for (const r of RESOURCES) total += counts[r] ?? 0;
  return total;
}

export function createInitialDevDeck(seed: string): DevCardType[] {
  const cards: DevCardType[] = [];
  for (const [type, count] of Object.entries(DEV_DECK_COMPOSITION) as Array<[DevCardType, number]>) {
    for (let i = 0; i < count; i++) cards.push(type);
  }
  return shuffle(cards, createRng(seed));
}

export function createDefaultSettings(boardSeed = 'catan-1', minPlayers = 3): LobbySettings {
  return {
    targetVP: 10,
    sbpEnabled: false,
    sbpDurationSec: 30,
    sbpAllowMaritime: true,
    sbpAllowPlayDevCards: true,
    turnTimerSec: 0,
    balancedBoard: true,
    boardSeed,
    minPlayers,
  };
}

export function createPlayerState(
  id: string,
  seatIndex: number,
  name: string,
  color: PlayerColor,
  isHost: boolean,
): PlayerState {
  return {
    id,
    seatIndex,
    name,
    color,
    ready: false,
    isHost,
    connected: true,
    disconnectedAt: null,
    autoCollect: false,
    resources: emptyResourceCounts(),
    devCards: [],
    playedKnights: 0,
    playedDevCards: emptyPlayedDevCards(),
    playedDevThisTurn: false,
    pieces: { settlements: [], cities: [], roads: [] },
    pendingClaims: emptyResourceCounts(),
    pendingClaimSources: {},
  };
}

export function createLobbyState(settings: LobbySettings): GameState {
  const board = generateBoard(settings.boardSeed, { balanced: settings.balancedBoard });
  const desertHex = board.hexOrder.find((id) => board.hexes[id].terrain === 'desert') ?? board.hexOrder[0];
  return {
    stateVersion: 1,
    phase: 'lobby',
    returnPhase: null,
    settings: { ...settings },
    board,
    players: {},
    turnOrder: [],
    turnIndex: 0,
    turnNumber: 0,
    orderRoll: null,
    setup: null,
    lastRoll: null,
    discardRequired: {},
    robberHexId: desertHex,
    robberCandidates: [],
    roadBuildingRemaining: 0,
    sbpQueue: [],
    sbpIndex: 0,
    sbpOwnerId: null,
    bank: fullBankCounts(),
    devDeck: [],
    tradeOffers: [],
    longestRoadHolder: null,
    longestRoadLength: 0,
    largestArmyHolder: null,
    largestArmyCount: 0,
    winnerId: null,
    stats: {
      rollHistogram: {},
      resourcesProduced: {},
      robberHits: {},
      tradesCompleted: 0,
      totalTurns: 0,
    },
  };
}

export function startGameState(
  lobby: GameState,
  turnOrder: string[],
  devDeckSeed: string,
  robberPickIndex = 0,
  useOrderRoll = false,
): { state: GameState; events: GameEvent[] } {
  const state = structuredClone(lobby);
  const deserts = state.board.hexOrder.filter((id) => state.board.hexes[id].terrain === 'desert');
  const robberHexId = deserts[robberPickIndex % deserts.length] ?? state.board.hexOrder[0];

  const enableOrderRoll = useOrderRoll && turnOrder.length > 1;
  if (turnOrder.length < 4) {
    state.settings.sbpEnabled = false;
  }
  state.phase = enableOrderRoll ? 'order_roll' : 'setup';
  state.returnPhase = null;
  state.turnOrder = turnOrder.slice();
  state.turnIndex = 0;
  state.turnNumber = 1;
  state.orderRoll = enableOrderRoll
    ? {
        round: 1,
        contenders: turnOrder.slice(),
        rollerIndex: 0,
        rolls: {},
        lastTiedTotal: null,
      }
    : null;
  state.setup = enableOrderRoll
    ? null
    : {
        round: 1,
        step: 'settlement',
        orderIndex: 0,
        lastSettlementVertexId: null,
      };
  state.lastRoll = null;
  state.discardRequired = {};
  state.robberHexId = robberHexId;
  state.robberCandidates = [];
  state.roadBuildingRemaining = 0;
  state.sbpQueue = [];
  state.sbpIndex = 0;
  state.sbpOwnerId = null;
  state.bank = fullBankCounts();
  state.devDeck = createInitialDevDeck(devDeckSeed);
  state.tradeOffers = [];
  state.longestRoadHolder = null;
  state.longestRoadLength = 0;
  state.largestArmyHolder = null;
  state.largestArmyCount = 0;
  state.winnerId = null;
  state.stats = {
    rollHistogram: {},
    resourcesProduced: {},
    robberHits: {},
    tradesCompleted: 0,
    totalTurns: 0,
  };

  for (const pId of Object.keys(state.players)) {
    const p = state.players[pId];
    p.resources = emptyResourceCounts();
    p.devCards = [];
    p.playedKnights = 0;
    p.playedDevCards = emptyPlayedDevCards();
    p.playedDevThisTurn = false;
    p.pieces = { settlements: [], cities: [], roads: [] };
    p.pendingClaims = emptyResourceCounts();
    p.pendingClaimSources = {};
    state.stats.resourcesProduced[pId] = emptyResourceCounts();
    state.stats.robberHits[pId] = 0;
  }

  state.stateVersion++;
  return {
    state,
    events: [{ type: 'gameStarted', turnOrder: state.turnOrder.slice(), robberHexId }],
  };
}

export function getActivePlayerId(state: GameState): string | null {
  if (state.phase === 'order_roll' && state.orderRoll) {
    return state.orderRoll.contenders[state.orderRoll.rollerIndex] ?? null;
  }
  if (state.phase === 'setup' && state.setup) {
    return state.turnOrder[state.setup.orderIndex] ?? null;
  }
  if (state.phase === 'sbp' || state.returnPhase === 'sbp') {
    return state.sbpQueue[state.sbpIndex] ?? null;
  }
  if (state.phase === 'lobby' || state.phase === 'gameover') {
    return null;
  }
  return state.turnOrder[state.turnIndex] ?? null;
}

function getAllOccupiedVertices(state: GameState): Map<string, { playerId: string; kind: 'settlement' | 'city' }> {
  const map = new Map<string, { playerId: string; kind: 'settlement' | 'city' }>();
  for (const [pId, p] of Object.entries(state.players)) {
    for (const v of p.pieces.settlements) map.set(v, { playerId: pId, kind: 'settlement' });
    for (const v of p.pieces.cities) map.set(v, { playerId: pId, kind: 'city' });
  }
  return map;
}

function getAllOccupiedEdges(state: GameState): Map<string, string> {
  const map = new Map<string, string>();
  for (const [pId, p] of Object.entries(state.players)) {
    for (const e of p.pieces.roads) map.set(e, pId);
  }
  return map;
}

export function isDistanceRuleSatisfied(
  board: BoardData,
  occupiedVertices: Map<string, unknown>,
  vertexId: string,
): boolean {
  if (occupiedVertices.has(vertexId)) return false;
  for (const adjV of board.vertexToVertices[vertexId] ?? []) {
    if (occupiedVertices.has(adjV)) return false;
  }
  return true;
}

export function isEdgeConnectedForPlayer(
  state: GameState,
  playerId: string,
  edgeId: string,
  occupiedVertices = getAllOccupiedVertices(state),
  occupiedEdges = getAllOccupiedEdges(state),
): boolean {
  if (occupiedEdges.has(edgeId)) return false;
  const pair = state.board.edgeToVertices[edgeId];
  if (!pair) return false;

  for (const vId of pair) {
    const occ = occupiedVertices.get(vId);
    if (occ) {
      // Own settlement/city allows connecting directly; opponent settlement/city blocks passing through this vertex
      if (occ.playerId === playerId) return true;
      continue;
    }
    // Unoccupied vertex: check if player owns another road touching vId
    for (const adjEdge of state.board.vertexToEdges[vId] ?? []) {
      if (adjEdge !== edgeId && occupiedEdges.get(adjEdge) === playerId) {
        return true;
      }
    }
  }
  return false;
}

export function getLegalSettlementVertices(
  state: GameState,
  playerId: string,
  isSetup = false,
): string[] {
  const player = state.players[playerId];
  if (!player || player.pieces.settlements.length >= PIECE_LIMITS.settlements) return [];
  const occupiedVertices = getAllOccupiedVertices(state);
  const occupiedEdges = getAllOccupiedEdges(state);

  const out: string[] = [];
  for (const vId of state.board.vertexOrder) {
    if (!isDistanceRuleSatisfied(state.board, occupiedVertices, vId)) continue;
    if (isSetup) {
      out.push(vId);
    } else {
      const touchesOwnRoad = (state.board.vertexToEdges[vId] ?? []).some(
        (eId) => occupiedEdges.get(eId) === playerId,
      );
      if (touchesOwnRoad) out.push(vId);
    }
  }
  return out;
}

export function getLegalRoadEdges(
  state: GameState,
  playerId: string,
  mustTouchVertexId?: string | null,
): string[] {
  const player = state.players[playerId];
  if (!player || player.pieces.roads.length >= PIECE_LIMITS.roads) return [];
  const occupiedVertices = getAllOccupiedVertices(state);
  const occupiedEdges = getAllOccupiedEdges(state);

  if (mustTouchVertexId) {
    return (state.board.vertexToEdges[mustTouchVertexId] ?? []).filter(
      (eId) => !occupiedEdges.has(eId),
    );
  }

  return state.board.edgeOrder.filter((eId) =>
    isEdgeConnectedForPlayer(state, playerId, eId, occupiedVertices, occupiedEdges),
  );
}

export function getLegalCityVertices(state: GameState, playerId: string): string[] {
  const player = state.players[playerId];
  if (!player || player.pieces.cities.length >= PIECE_LIMITS.cities) return [];
  return player.pieces.settlements.slice();
}

export function getMaritimeRates(state: GameState, playerId: string): Record<Resource, number> {
  const rates: Record<Resource, number> = {
    lumber: 4,
    brick: 4,
    wool: 4,
    grain: 4,
    ore: 4,
  };
  const player = state.players[playerId];
  if (!player) return rates;

  const ownedVerts = new Set([...player.pieces.settlements, ...player.pieces.cities]);
  let hasGeneric = false;
  for (const harbor of state.board.harbors) {
    if (ownedVerts.has(harbor.v1) || ownedVerts.has(harbor.v2)) {
      if (harbor.type === 'generic') {
        hasGeneric = true;
      } else {
        rates[harbor.type] = 2;
      }
    }
  }
  if (hasGeneric) {
    for (const r of RESOURCES) {
      if (rates[r] > 3) rates[r] = 3;
    }
  }
  return rates;
}

export function getAvailableMaritimeRates(
  state: GameState,
  playerId: string,
): Record<Resource, number[]> {
  const player = state.players[playerId];
  const ownedVerts = player
    ? new Set([...player.pieces.settlements, ...player.pieces.cities])
    : new Set<string>();
  let hasGeneric = false;
  const specific = new Set<Resource>();
  if (player) {
    for (const harbor of state.board.harbors) {
      if (ownedVerts.has(harbor.v1) || ownedVerts.has(harbor.v2)) {
        if (harbor.type === 'generic') hasGeneric = true;
        else specific.add(harbor.type);
      }
    }
  }
  const out = {} as Record<Resource, number[]>;
  for (const r of RESOURCES) {
    const rates: number[] = [];
    if (specific.has(r)) rates.push(2);
    if (hasGeneric) rates.push(3);
    rates.push(4);
    out[r] = rates;
  }
  return out;
}

export function hasResources(
  hand: ResourceCounts,
  cost: Partial<ResourceCounts>,
): boolean {
  for (const r of RESOURCES) {
    const need = cost[r] ?? 0;
    if (need < 0 || hand[r] < need) return false;
  }
  return true;
}

function payResources(
  player: PlayerState,
  bank: ResourceCounts,
  cost: Partial<ResourceCounts>,
): void {
  for (const r of RESOURCES) {
    const need = cost[r] ?? 0;
    if (need > 0) {
      player.resources[r] -= need;
      bank[r] += need;
    }
  }
}

export function computePublicVP(state: GameState, playerId: string): number {
  const p = state.players[playerId];
  if (!p) return 0;
  let vp = p.pieces.settlements.length + p.pieces.cities.length * 2;
  if (state.longestRoadHolder === playerId) vp += 2;
  if (state.largestArmyHolder === playerId) vp += 2;
  return vp;
}

export function computeTotalVP(state: GameState, playerId: string): number {
  const p = state.players[playerId];
  if (!p) return 0;
  const vpCards = p.devCards.filter((c) => c.type === 'vp').length;
  return computePublicVP(state, playerId) + vpCards;
}

function checkWinnerOnOwnTurn(state: GameState, events: GameEvent[]): boolean {
  const ownerId = state.turnOrder[state.turnIndex];
  if (!ownerId) return false;
  const total = computeTotalVP(state, ownerId);
  if (total >= state.settings.targetVP) {
    state.phase = 'gameover';
    state.returnPhase = null;
    state.winnerId = ownerId;
    const vpBreakdown: Record<string, number> = {};
    for (const pId of state.turnOrder) {
      vpBreakdown[pId] = computeTotalVP(state, pId);
    }
    events.push({ type: 'gameWon', winnerId: ownerId, vpBreakdown });
    return true;
  }
  return false;
}

function syncLongestRoad(state: GameState, events: GameEvent[]): void {
  const next = updateLongestRoad(state.board, state.players, state.longestRoadHolder);
  if (next.holderId !== state.longestRoadHolder || next.length !== state.longestRoadLength) {
    state.longestRoadHolder = next.holderId;
    state.longestRoadLength = next.length;
    events.push({
      type: 'longestRoadChanged',
      holderId: next.holderId,
      length: next.length,
    });
  }
}

function syncLargestArmy(state: GameState, playerId: string, events: GameEvent[]): void {
  const count = state.players[playerId].playedKnights;
  if (count >= 3 && count > state.largestArmyCount) {
    state.largestArmyHolder = playerId;
    state.largestArmyCount = count;
    events.push({
      type: 'largestArmyChanged',
      holderId: playerId,
      count,
    });
  }
}

function claimPlayerResource(
  state: GameState,
  playerId: string,
  resource: Resource,
  events: GameEvent[],
  auto = false,
): boolean {
  const player = state.players[playerId];
  const amt = player.pendingClaims[resource] ?? 0;
  if (amt <= 0) return false;
  player.resources[resource] += amt;
  player.pendingClaims[resource] = 0;
  for (const hexId of Object.keys(player.pendingClaimSources)) {
    if (player.pendingClaimSources[hexId][resource]) {
      delete player.pendingClaimSources[hexId][resource];
      if (Object.keys(player.pendingClaimSources[hexId]).length === 0) {
        delete player.pendingClaimSources[hexId];
      }
    }
  }
  events.push({ type: 'resourceClaimed', playerId, resource, amount: amt, auto });
  return true;
}

function pruneUnaffordableOffers(state: GameState, events: GameEvent[]): void {
  const remaining: TradeOffer[] = [];
  for (const offer of state.tradeOffers) {
    const proposer = state.players[offer.fromPlayerId];
    if (proposer && hasResources(proposer.resources, offer.give)) {
      remaining.push(offer);
    } else {
      events.push({ type: 'tradeCancelled', offerId: offer.id });
    }
  }
  state.tradeOffers = remaining;
}

function advanceTurn(state: GameState, events: GameEvent[]): void {
  state.turnIndex = (state.turnIndex + 1) % state.turnOrder.length;
  state.turnNumber++;
  state.phase = 'roll';
  state.returnPhase = null;
  state.sbpOwnerId = null;
  state.sbpQueue = [];
  state.sbpIndex = 0;
  state.stats.totalTurns++;

  const nextId = state.turnOrder[state.turnIndex];
  if (nextId && state.players[nextId]) {
    state.players[nextId].playedDevThisTurn = false;
  }
  events.push({ type: 'turnStarted', playerId: nextId, turnNumber: state.turnNumber });
  checkWinnerOnOwnTurn(state, events);
}

export function canAffordAnySbpAction(state: GameState, playerId: string): boolean {
  const p = state.players[playerId];
  if (!p) return false;
  if (hasResources(p.resources, BUILDING_COSTS.road) && getLegalRoadEdges(state, playerId).length > 0) {
    return true;
  }
  if (hasResources(p.resources, BUILDING_COSTS.settlement) && getLegalSettlementVertices(state, playerId).length > 0) {
    return true;
  }
  if (hasResources(p.resources, BUILDING_COSTS.city) && getLegalCityVertices(state, playerId).length > 0) {
    return true;
  }
  if (hasResources(p.resources, BUILDING_COSTS.devCard) && state.devDeck.length > 0) {
    return true;
  }
  if (state.settings.sbpAllowPlayDevCards && !p.playedDevThisTurn) {
    const hasPlayableDev = p.devCards.some(
      (c) => c.type !== 'vp' && c.boughtTurn < state.turnNumber,
    );
    if (hasPlayableDev) return true;
  }
  if (state.settings.sbpAllowMaritime) {
    const rates = getMaritimeRates(state, playerId);
    const hasAnyBank = RESOURCES.some((r) => state.bank[r] > 0);
    if (hasAnyBank && RESOURCES.some((r) => p.resources[r] >= rates[r])) {
      return true;
    }
  }
  return false;
}

function validateTradeBundles(
  give: Partial<ResourceCounts>,
  get: Partial<ResourceCounts>,
): string | null {
  let giveTotal = 0;
  let getTotal = 0;
  for (const r of RESOURCES) {
    const g = give[r] ?? 0;
    const t = get[r] ?? 0;
    if (!Number.isInteger(g) || g < 0 || !Number.isInteger(t) || t < 0) {
      return 'Trade quantities must be non-negative integers.';
    }
    if (g > 0 && t > 0) {
      return 'Cannot trade a resource for the same resource type.';
    }
    giveTotal += g;
    getTotal += t;
  }
  if (giveTotal < 1 || getTotal < 1) {
    return 'Trades must offer at least 1 card and request at least 1 card (no free trades or gifting).';
  }
  return null;
}

export function applyAction(
  prevState: GameState,
  playerId: string,
  action: GameAction,
  rngCtx: ActionRngContext = {},
): { state: GameState; events: GameEvent[] } | { error: string } {
  if (prevState.phase === 'lobby') return { error: 'Game has not started yet.' };
  if (prevState.phase === 'gameover') return { error: 'Game is already over.' };
  if (!prevState.players[playerId]) return { error: 'Unknown player.' };

  const state = structuredClone(prevState);
  const events: GameEvent[] = [];
  const player = state.players[playerId];
  const activeId = getActivePlayerId(state);

  // Manual claims can be collected anytime before the next dice roll (even out of turn / SBP)
  if (action.type === 'claimResource') {
    if (player.pendingClaims[action.resource] <= 0) {
      return { error: `No pending ${action.resource} to claim.` };
    }
    claimPlayerResource(state, playerId, action.resource, events, false);
    state.stateVersion++;
    return { state, events };
  }

  if (action.type === 'claimAll') {
    let claimedAny = false;
    for (const r of RESOURCES) {
      if (claimPlayerResource(state, playerId, r, events, false)) claimedAny = true;
    }
    if (!claimedAny) return { error: 'No pending resources to claim.' };
    state.stateVersion++;
    return { state, events };
  }

  // Trade responses & cancellations allowed outside strict turn-lock (within main phase)
  if (action.type === 'acceptTrade') {
    if (state.phase !== 'main') return { error: 'Trading is only allowed during the main turn phase.' };
    const idx = state.tradeOffers.findIndex((o) => o.id === action.offerId);
    if (idx === -1) return { error: 'Trade offer is no longer available.' };
    const offer = state.tradeOffers[idx];
    if (offer.fromPlayerId === playerId) return { error: 'Cannot accept your own trade offer.' };
    if (offer.toPlayerIds && !offer.toPlayerIds.includes(playerId)) {
      return { error: 'This trade offer was not sent to you.' };
    }
    const proposer = state.players[offer.fromPlayerId];
    if (!proposer) return { error: 'Proposer no longer exists.' };
    const bundleErr = validateTradeBundles(offer.give, offer.get);
    if (bundleErr) return { error: bundleErr };
    if (!hasResources(proposer.resources, offer.give)) {
      return { error: 'Proposer no longer has the offered resources.' };
    }
    if (!hasResources(player.resources, offer.get)) {
      return { error: 'You do not have the requested resources.' };
    }

    for (const r of RESOURCES) {
      const g = offer.give[r] ?? 0;
      const t = offer.get[r] ?? 0;
      proposer.resources[r] -= g;
      player.resources[r] += g;
      player.resources[r] -= t;
      proposer.resources[r] += t;
    }
    state.tradeOffers.splice(idx, 1);
    state.stats.tradesCompleted++;
    events.push({
      type: 'tradeAccepted',
      offerId: offer.id,
      fromPlayerId: proposer.id,
      toPlayerId: playerId,
    });
    pruneUnaffordableOffers(state, events);
    state.stateVersion++;
    return { state, events };
  }

  if (action.type === 'declineTrade') {
    if (state.phase !== 'main') return { error: 'No active trade phase.' };
    const offer = state.tradeOffers.find((o) => o.id === action.offerId);
    if (!offer) return { error: 'Trade offer not found.' };
    if (offer.fromPlayerId === playerId) return { error: 'Use cancelTrade for your own offer.' };
    if (!offer.declinedBy.includes(playerId)) offer.declinedBy.push(playerId);
    offer.interestedBy = offer.interestedBy.filter((id) => id !== playerId);
    events.push({ type: 'tradeDeclined', offerId: offer.id, playerId });
    state.stateVersion++;
    return { state, events };
  }

  if (action.type === 'markTradeInterested') {
    if (state.phase !== 'main') return { error: 'No active trade phase.' };
    const offer = state.tradeOffers.find((o) => o.id === action.offerId);
    if (!offer) return { error: 'Trade offer not found.' };
    if (offer.fromPlayerId === playerId) return { error: 'Cannot mark interest on your own offer.' };
    if (!offer.interestedBy.includes(playerId)) offer.interestedBy.push(playerId);
    events.push({ type: 'tradeInterested', offerId: offer.id, playerId });
    state.stateVersion++;
    return { state, events };
  }

  if (action.type === 'cancelTrade') {
    const idx = state.tradeOffers.findIndex((o) => o.id === action.offerId);
    if (idx === -1) return { error: 'Trade offer not found.' };
    if (state.tradeOffers[idx].fromPlayerId !== playerId) {
      return { error: 'Only the proposer can cancel this trade.' };
    }
    state.tradeOffers.splice(idx, 1);
    events.push({ type: 'tradeCancelled', offerId: action.offerId });
    state.stateVersion++;
    return { state, events };
  }

  // Discard phase: any player in discardRequired can submit
  if (action.type === 'discardCards') {
    if (state.phase !== 'discard') return { error: 'Not in discard phase.' };
    const required = state.discardRequired[playerId];
    if (!required) return { error: 'You do not need to discard.' };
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

  // All remaining actions require being the active player
  if (activeId !== playerId) {
    return { error: 'It is not your turn.' };
  }

  // ORDER ROLL PHASE (dice roll-off with tie-breakers; winner goes first in clockwise order)
  if (state.phase === 'order_roll' && state.orderRoll) {
    if (action.type !== 'rollDice') {
      return { error: 'Roll the dice to decide turn order.' };
    }
    const rolled = rngCtx.rollDice
      ? rngCtx.rollDice()
      : { d1: 3, d2: 4, seed: `order-${state.orderRoll.round}-${playerId}`, rollId: `or-${state.stateVersion}` };
    const total = rolled.d1 + rolled.d2;
    const rollInfo = {
      rollId: rolled.rollId,
      seed: rolled.seed,
      d1: rolled.d1,
      d2: rolled.d2,
      total,
      rollerId: playerId,
    };
    const currentRound = state.orderRoll.round;
    state.lastRoll = rollInfo;
    state.orderRoll.rolls[playerId] = { d1: rolled.d1, d2: rolled.d2, total };
    state.orderRoll.rollerIndex++;

    if (state.orderRoll.rollerIndex < state.orderRoll.contenders.length) {
      events.push({
        type: 'orderDiceRolled',
        playerId,
        round: currentRound,
        roll: rollInfo,
      });
    } else {
      const contenders = state.orderRoll.contenders;
      let maxTotal = -1;
      for (const id of contenders) {
        const r = state.orderRoll.rolls[id];
        if (r && r.total > maxTotal) maxTotal = r.total;
      }
      const winners = contenders.filter((id) => state.orderRoll!.rolls[id]?.total === maxTotal);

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

  // SETUP PHASE
  if (state.phase === 'setup' && state.setup) {
    if (action.type === 'placeSetupSettlement') {
      if (state.setup.step !== 'settlement') return { error: 'Place your setup road next.' };
      const legal = getLegalSettlementVertices(state, playerId, true);
      if (!legal.includes(action.vertexId)) {
        return { error: 'Illegal settlement placement (distance rule or occupied).' };
      }
      player.pieces.settlements.push(action.vertexId);
      state.setup.step = 'road';
      state.setup.lastSettlementVertexId = action.vertexId;

      let granted: Partial<ResourceCounts> | undefined;
      if (state.setup.round === 2) {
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
      if (state.setup.step !== 'road') return { error: 'Place your setup settlement first.' };
      const legal = getLegalRoadEdges(state, playerId, state.setup.lastSettlementVertexId);
      if (!legal.includes(action.edgeId)) {
        return { error: 'Setup road must connect to the settlement you just placed.' };
      }
      player.pieces.roads.push(action.edgeId);
      events.push({ type: 'setupRoadPlaced', playerId, edgeId: action.edgeId });

      // Advance snake draft
      if (state.setup.round === 1) {
        if (state.setup.orderIndex < state.turnOrder.length - 1) {
          state.setup.orderIndex++;
          state.setup.step = 'settlement';
          state.setup.lastSettlementVertexId = null;
        } else {
          state.setup.round = 2;
          state.setup.step = 'settlement';
          state.setup.lastSettlementVertexId = null;
        }
      } else {
        if (state.setup.orderIndex > 0) {
          state.setup.orderIndex--;
          state.setup.step = 'settlement';
          state.setup.lastSettlementVertexId = null;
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

  // ROLL PHASE
  if (state.phase === 'roll') {
    if (action.type === 'playKnight') {
      return handlePlayDevCard(state, playerId, 'knight', action, rngCtx, events);
    }
    if (action.type !== 'rollDice') {
      return { error: 'You must roll the dice first.' };
    }

    // 1. Return any unclaimed pending claims from previous turns back to the bank
    const expiredClaims: Record<string, Partial<ResourceCounts>> = {};
    for (const [pId, p] of Object.entries(state.players)) {
      let hadAny = false;
      const pExp: Partial<ResourceCounts> = {};
      for (const r of RESOURCES) {
        const amt = p.pendingClaims[r];
        if (amt > 0) {
          state.bank[r] += amt;
          p.pendingClaims[r] = 0;
          pExp[r] = amt;
          hadAny = true;
        }
      }
      p.pendingClaimSources = {};
      if (hadAny) expiredClaims[pId] = pExp;
    }

    // 2. Roll dice
    const rolled = rngCtx.rollDice
      ? rngCtx.rollDice()
      : { d1: 3, d2: 4, seed: `roll-${state.turnNumber}`, rollId: `r-${state.turnNumber}` };
    const total = rolled.d1 + rolled.d2;
    const rollInfo = {
      rollId: rolled.rollId,
      seed: rolled.seed,
      d1: rolled.d1,
      d2: rolled.d2,
      total,
      rollerId: playerId,
    };
    state.lastRoll = rollInfo;
    state.stats.rollHistogram[total] = (state.stats.rollHistogram[total] ?? 0) + 1;
    events.push({
      type: 'diceRolled',
      roll: rollInfo,
      expiredClaims: Object.keys(expiredClaims).length > 0 ? expiredClaims : undefined,
    });

    if (total === 7) {
      const required: Record<string, number> = {};
      for (const pId of state.turnOrder) {
        const count = sumResources(state.players[pId].resources);
        if (count > 7) {
          required[pId] = Math.floor(count / 2);
        }
      }
      state.returnPhase = 'main';
      if (Object.keys(required).length > 0) {
        state.discardRequired = required;
        state.phase = 'discard';
        events.push({ type: 'discardRequired', required: { ...required } });
      } else {
        state.phase = 'robber_move';
      }
      state.stateVersion++;
      return { state, events };
    }

    // Non-7 production: compute entitlements per player & per hex
    const owedByResPlayer: Record<Resource, Record<string, number>> = {
      lumber: {},
      brick: {},
      wool: {},
      grain: {},
      ore: {},
    };
    const owedByResPlayerHex: Record<Resource, Record<string, Record<string, number>>> = {
      lumber: {},
      brick: {},
      wool: {},
      grain: {},
      ore: {},
    };

    const occupiedVerts = getAllOccupiedVertices(state);
    for (const hId of state.board.hexOrder) {
      if (hId === state.robberHexId) continue;
      const hex = state.board.hexes[hId];
      if (hex.numberToken !== total) continue;
      const res = TERRAIN_TO_RESOURCE[hex.terrain];
      if (!res) continue;

      for (const vId of state.board.hexToVertices[hId] ?? []) {
        const occ = occupiedVerts.get(vId);
        if (!occ) continue;
        const yieldAmt = occ.kind === 'city' ? 2 : 1;
        owedByResPlayer[res][occ.playerId] = (owedByResPlayer[res][occ.playerId] ?? 0) + yieldAmt;
        if (!owedByResPlayerHex[res][occ.playerId]) owedByResPlayerHex[res][occ.playerId] = {};
        owedByResPlayerHex[res][occ.playerId][hId] =
          (owedByResPlayerHex[res][occ.playerId][hId] ?? 0) + yieldAmt;
      }
    }

    const entitlements: Record<string, Partial<ResourceCounts>> = {};
    const shortages: Resource[] = [];

    for (const res of RESOURCES) {
      const playerMap = owedByResPlayer[res];
      const owedPlayers = Object.keys(playerMap).filter((id) => playerMap[id] > 0);
      if (owedPlayers.length === 0) continue;

      const totalOwed = owedPlayers.reduce((sum, id) => sum + playerMap[id], 0);
      const stock = state.bank[res];

      if (totalOwed <= stock) {
        state.bank[res] -= totalOwed;
        for (const pId of owedPlayers) {
          const amt = playerMap[pId];
          state.players[pId].pendingClaims[res] += amt;
          if (!entitlements[pId]) entitlements[pId] = {};
          entitlements[pId][res] = amt;
          state.stats.resourcesProduced[pId][res] += amt;
          for (const [hId, hAmt] of Object.entries(owedByResPlayerHex[res][pId] ?? {})) {
            if (!state.players[pId].pendingClaimSources[hId]) {
              state.players[pId].pendingClaimSources[hId] = {};
            }
            state.players[pId].pendingClaimSources[hId][res] =
              (state.players[pId].pendingClaimSources[hId][res] ?? 0) + hAmt;
          }
        }
      } else {
        shortages.push(res);
        // Bank shortage rule: only 1 player owed -> gets whatever is left; >1 owed -> nobody gets any
        if (owedPlayers.length === 1 && stock > 0) {
          const soleId = owedPlayers[0];
          state.bank[res] = 0;
          state.players[soleId].pendingClaims[res] += stock;
          if (!entitlements[soleId]) entitlements[soleId] = {};
          entitlements[soleId][res] = stock;
          state.stats.resourcesProduced[soleId][res] += stock;

          let remainingToAllocate = stock;
          for (const [hId, hAmt] of Object.entries(owedByResPlayerHex[res][soleId] ?? {})) {
            if (remainingToAllocate <= 0) break;
            const take = Math.min(remainingToAllocate, hAmt);
            if (!state.players[soleId].pendingClaimSources[hId]) {
              state.players[soleId].pendingClaimSources[hId] = {};
            }
            state.players[soleId].pendingClaimSources[hId][res] =
              (state.players[soleId].pendingClaimSources[hId][res] ?? 0) + take;
            remainingToAllocate -= take;
          }
        }
      }
    }

    events.push({ type: 'productionReserved', entitlements, shortages });

    // Auto-collect for players who opted in
    for (const pId of state.turnOrder) {
      if (state.players[pId].autoCollect) {
        for (const r of RESOURCES) {
          claimPlayerResource(state, pId, r, events, true);
        }
      }
    }

    state.phase = 'main';
    state.stateVersion++;
    return { state, events };
  }

  // ROBBER MOVE PHASE
  if (state.phase === 'robber_move') {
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

  // ROBBER STEAL PHASE
  if (state.phase === 'robber_steal') {
    if (action.type !== 'stealCard') return { error: 'Pick a player to steal from.' };
    if (!state.robberCandidates.includes(action.victimId)) {
      return { error: 'Invalid steal target.' };
    }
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

  // ROAD BUILDING SUB-PHASE
  if (state.phase === 'road_building') {
    if (action.type !== 'placeFreeRoad') {
      return { error: 'Finish placing your free roads from Road Building.' };
    }
    const legal = getLegalRoadEdges(state, playerId);
    if (!legal.includes(action.edgeId)) {
      return { error: 'Illegal road placement.' };
    }
    player.pieces.roads.push(action.edgeId);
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

  // MAIN PHASE OR SBP PHASE
  const isMain = state.phase === 'main';
  const isSbp = state.phase === 'sbp';
  if (!isMain && !isSbp) {
    return { error: `Action ${action.type} not allowed in phase ${state.phase}.` };
  }

  switch (action.type) {
    case 'buildRoad': {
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

    case 'buildSettlement': {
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

    case 'buildCity': {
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

    case 'buyDevCard': {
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

    case 'playKnight':
    case 'playRoadBuilding':
    case 'playYearOfPlenty':
    case 'playMonopoly': {
      if (isSbp && !state.settings.sbpAllowPlayDevCards) {
        return { error: 'Playing development cards during Special Building Phase is disabled.' };
      }
      const cardType: DevCardType =
        action.type === 'playKnight'
          ? 'knight'
          : action.type === 'playRoadBuilding'
            ? 'roadBuilding'
            : action.type === 'playYearOfPlenty'
              ? 'yearOfPlenty'
              : 'monopoly';
      return handlePlayDevCard(state, playerId, cardType, action, rngCtx, events);
    }

    case 'maritimeTrade': {
      if (isSbp && !state.settings.sbpAllowMaritime) {
        return { error: 'Trading is not allowed during Special Building Phase.' };
      }
      if (action.giveResource === action.getResource) {
        return { error: 'Cannot trade a resource for itself.' };
      }
      const availableRates = getAvailableMaritimeRates(state, playerId)[action.giveResource];
      if (!availableRates.includes(action.giveAmount)) {
        return {
          error: `Available rates for ${action.giveResource} are ${availableRates.map((r) => `${r}:1`).join(', ')}.`,
        };
      }
      const giveAmt = action.giveAmount;
      if (player.resources[action.giveResource] < giveAmt) {
        return { error: `Not enough ${action.giveResource}.` };
      }
      if (state.bank[action.getResource] < 1) {
        return { error: `Bank is out of ${action.getResource}.` };
      }
      player.resources[action.giveResource] -= giveAmt;
      state.bank[action.giveResource] += giveAmt;
      state.bank[action.getResource] -= 1;
      player.resources[action.getResource] += 1;
      events.push({
        type: 'maritimeTraded',
        playerId,
        giveResource: action.giveResource,
        giveAmount: giveAmt,
        getResource: action.getResource,
      });
      if (isMain) pruneUnaffordableOffers(state, events);
      state.stateVersion++;
      return { state, events };
    }

    case 'offerTrade': {
      if (isSbp) return { error: 'Player trading is not allowed during Special Building Phase.' };
      const bundleErr = validateTradeBundles(action.give, action.get);
      if (bundleErr) return { error: bundleErr };
      if (!hasResources(player.resources, action.give)) {
        return { error: 'You do not have the resources you are offering.' };
      }
      if (action.toPlayerIds) {
        if (action.toPlayerIds.length === 0 || action.toPlayerIds.includes(playerId)) {
          return { error: 'Invalid trade recipients.' };
        }
      }
      const offer: TradeOffer = {
        id: rngCtx.nextId ? rngCtx.nextId() : `tr_${state.stateVersion}`,
        fromPlayerId: playerId,
        toPlayerIds: action.toPlayerIds ? action.toPlayerIds.slice() : null,
        give: { ...action.give },
        get: { ...action.get },
        declinedBy: [],
        interestedBy: [],
        createdAt: state.stateVersion,
      };
      state.tradeOffers.push(offer);
      events.push({ type: 'tradeOffered', offer });
      state.stateVersion++;
      return { state, events };
    }

    case 'endTurn': {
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

    case 'passSbp': {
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

    default:
      return { error: `Action ${action.type} is not valid right now.` };
  }
}

function handlePlayDevCard(
  state: GameState,
  playerId: string,
  cardType: DevCardType,
  action: GameAction,
  _rngCtx: ActionRngContext,
  events: GameEvent[],
): { state: GameState; events: GameEvent[] } | { error: string } {
  const player = state.players[playerId];
  if (player.playedDevThisTurn) {
    return { error: 'You can only play one development card per turn.' };
  }
  const idx = player.devCards.findIndex(
    (c) => c.type === cardType && c.boughtTurn < state.turnNumber,
  );
  if (idx === -1) {
    const hasNew = player.devCards.some((c) => c.type === cardType);
    return {
      error: hasNew
        ? 'Development cards cannot be played on the same turn they were bought.'
        : `You do not have a playable ${cardType} card.`,
    };
  }

  const currentPhase = state.phase as 'roll' | 'main' | 'sbp';
  if (!player.playedDevCards) {
    player.playedDevCards = emptyPlayedDevCards();
  }

  if (cardType === 'knight') {
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedKnights++;
    player.playedDevCards.knight++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'knight' });
    syncLargestArmy(state, playerId, events);
    state.returnPhase = currentPhase;
    state.phase = 'robber_move';
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'roadBuilding') {
    const remainingPieces = PIECE_LIMITS.roads - player.pieces.roads.length;
    const legalSpots = getLegalRoadEdges(state, playerId).length;
    const count = Math.min(2, remainingPieces, legalSpots);
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.roadBuilding++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'roadBuilding' });
    if (count > 0) {
      state.returnPhase = currentPhase;
      state.roadBuildingRemaining = count;
      state.phase = 'road_building';
    } else if (currentPhase === 'main') {
      checkWinnerOnOwnTurn(state, events);
    }
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'yearOfPlenty') {
    if (action.type !== 'playYearOfPlenty') return { error: 'Invalid Year of Plenty action.' };
    const [r1, r2] = action.resources;
    const taken: Resource[] = [];
    if (state.bank[r1] > 0) {
      state.bank[r1]--;
      player.resources[r1]++;
      taken.push(r1);
    }
    if (state.bank[r2] > 0) {
      state.bank[r2]--;
      player.resources[r2]++;
      taken.push(r2);
    }
    if (taken.length === 0) {
      return { error: 'Bank has none of the requested resources.' };
    }
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.yearOfPlenty++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'yearOfPlenty' });
    events.push({ type: 'yearOfPlentyTaken', playerId, resources: taken });
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'monopoly') {
    if (action.type !== 'playMonopoly') return { error: 'Invalid Monopoly action.' };
    const res = action.resource;
    let totalTaken = 0;
    const fromPlayers: Record<string, number> = {};
    for (const [otherId, other] of Object.entries(state.players)) {
      if (otherId === playerId) continue;
      const amt = other.resources[res];
      if (amt > 0) {
        other.resources[res] = 0;
        player.resources[res] += amt;
        totalTaken += amt;
        fromPlayers[otherId] = amt;
      }
    }
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.monopoly++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'monopoly' });
    events.push({ type: 'monopolyClaimed', playerId, resource: res, totalTaken, fromPlayers });
    if (currentPhase === 'main') pruneUnaffordableOffers(state, events);
    state.stateVersion++;
    return { state, events };
  }

  return { error: 'Victory Point cards are never played manually.' };
}
