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
        isBot: Boolean(p.isBot),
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

export interface MaritimeTradeLeg {
  giveResource: Resource;
  giveAmount: number;
  getResource: Resource;
}

export type MaritimeTradePlanResult =
  | { ok: true; trades: MaritimeTradeLeg[] }
  | { ok: false; reason: string };

function decomposeMaritimeAmount(
  amount: number,
  rates: readonly number[],
): Map<number, number[]> {
  const dp: Array<Map<number, number[]>> = Array.from(
    { length: amount + 1 },
    () => new Map<number, number[]>(),
  );
  dp[0].set(0, []);

  for (let s = 1; s <= amount; s++) {
    for (const rate of rates) {
      if (rate <= 0 || rate > s) continue;
      for (const [prevCount, prevList] of dp[s - rate]) {
        const nextCount = prevCount + 1;
        if (!dp[s].has(nextCount)) {
          dp[s].set(nextCount, [...prevList, rate]);
        }
      }
    }
  }
  return dp[amount];
}

export function planMaritimeTrade(
  give: ResourceCounts,
  get: ResourceCounts,
  availableRatesByRes: Record<Resource, number[]>,
  playerResources: ResourceCounts,
  bank: ResourceCounts,
): MaritimeTradePlanResult {
  const giveSum = sumResources(give);
  const getSum = sumResources(get);

  if (giveSum <= 0 || getSum <= 0) {
    return { ok: false, reason: 'Trade not possible — select cards on both sides.' };
  }
  if (RESOURCES.some((r) => give[r] > 0 && get[r] > 0)) {
    return { ok: false, reason: 'Trade not possible — cannot trade a resource for itself.' };
  }
  if (!hasResources(playerResources, give)) {
    return { ok: false, reason: 'Trade not possible — you do not have enough cards.' };
  }
  if (RESOURCES.some((r) => get[r] > bank[r])) {
    return { ok: false, reason: 'Trade not possible — bank does not have enough cards.' };
  }

  let combined = new Map<number, Array<{ giveResource: Resource; giveAmount: number }>>([
    [0, []],
  ]);

  for (const r of RESOURCES) {
    if (give[r] <= 0) continue;
    const perRes = decomposeMaritimeAmount(give[r], availableRatesByRes[r] ?? [4]);
    const nextCombined = new Map<
      number,
      Array<{ giveResource: Resource; giveAmount: number }>
    >();

    for (const [c1, legs1] of combined) {
      for (const [c2, ratesList] of perRes) {
        const totalCount = c1 + c2;
        if (totalCount <= getSum && !nextCombined.has(totalCount)) {
          nextCombined.set(totalCount, [
            ...legs1,
            ...ratesList.map((giveAmount) => ({ giveResource: r, giveAmount })),
          ]);
        }
      }
    }
    combined = nextCombined;
  }

  const matchedLegs = combined.get(getSum);
  if (!matchedLegs) {
    return { ok: false, reason: 'Trade not possible with your current bank/port rates.' };
  }

  const wantList: Resource[] = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < get[r]; i++) {
      wantList.push(r);
    }
  }

  const trades: MaritimeTradeLeg[] = matchedLegs.map((leg, idx) => ({
    giveResource: leg.giveResource,
    giveAmount: leg.giveAmount,
    getResource: wantList[idx],
  }));

  return { ok: true, trades };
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
