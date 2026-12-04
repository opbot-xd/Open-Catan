import { BUILDING_COSTS, PIECE_LIMITS, RESOURCES } from '../board/config.js';
import type {
  BoardData,
  ClientGameState,
  DevCardType,
  GameState,
  PlayerState,
  Resource,
  ResourceCounts,
  TradeOffer,
} from '../types.js';
import { emptyResourceCounts } from './stateFactory.js';

export function sumResources(counts: Partial<ResourceCounts>): number {
  let total = 0;
  for (const r of RESOURCES) total += counts[r] ?? 0;
  return total;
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

export function getActivePlayerId(
  state: Pick<
    GameState,
    'phase' | 'returnPhase' | 'orderRoll' | 'setup' | 'sbpQueue' | 'sbpIndex' | 'turnOrder' | 'turnIndex'
  >,
): string | null {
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

export function getIncomingTradeOffers(
  state: Pick<ClientGameState, 'tradeOffers'>,
  playerId: string,
): TradeOffer[] {
  return state.tradeOffers.filter(
    (o) =>
      o.fromPlayerId !== playerId &&
      (!o.toPlayerIds || o.toPlayerIds.includes(playerId)) &&
      !o.declinedBy.includes(playerId),
  );
}

/** Builds a GameState view from a redacted ClientGameState so shared rule queries work without type casts. */
export function clientStateToRuleState(clientState: ClientGameState): GameState {
  const players: Record<string, PlayerState> = {};
  for (const [id, p] of Object.entries(clientState.players)) {
    if (clientState.self?.id === id) {
      players[id] = clientState.self;
    } else {
      players[id] = {
        id: p.id,
        seatIndex: p.seatIndex,
        name: p.name,
        color: p.color,
        ready: p.ready,
        isHost: p.isHost,
        connected: p.connected,
        disconnectedAt: p.disconnectedAt,
        autoCollect: p.autoCollect,
        resources: emptyResourceCounts(),
        devCards: [],
        playedKnights: p.playedKnights,
        playedDevCards: { ...p.playedDevCards },
        playedDevThisTurn: p.playedDevThisTurn,
        pieces: p.pieces,
        pendingClaims: emptyResourceCounts(),
        pendingClaimSources: {},
      };
    }
  }
  return {
    ...clientState,
    players,
    devDeck: new Array<DevCardType>(clientState.devDeckCount).fill('knight'),
  };
}

export function getAllOccupiedVertices(
  state: GameState,
): Map<string, { playerId: string; kind: 'settlement' | 'city' }> {
  const map = new Map<string, { playerId: string; kind: 'settlement' | 'city' }>();
  for (const [pId, p] of Object.entries(state.players)) {
    for (const v of p.pieces.settlements) map.set(v, { playerId: pId, kind: 'settlement' });
    for (const v of p.pieces.cities) map.set(v, { playerId: pId, kind: 'city' });
  }
  return map;
}

export function getAllOccupiedEdges(state: GameState): Map<string, string> {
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
