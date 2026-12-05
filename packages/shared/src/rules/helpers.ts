import { RESOURCES } from '../board/config.js';
import type {
  GameEvent,
  GameState,
  PlayerState,
  Resource,
  ResourceCounts,
  TradeOffer,
} from '../types.js';
import { updateLongestRoad } from './longestRoad.js';
import { computeTotalVP, hasResources } from './queries.js';

export type ActionResult = { state: GameState; events: GameEvent[] } | { error: string };

export function payResources(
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

export function checkWinnerOnOwnTurn(state: GameState, events: GameEvent[]): boolean {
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

export function syncLongestRoad(state: GameState, events: GameEvent[]): void {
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

export function syncLargestArmy(state: GameState, playerId: string, events: GameEvent[]): void {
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

export function claimPlayerResource(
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

export function autoClaimAllPlayers(state: GameState, events: GameEvent[]): void {
  for (const pId of state.turnOrder) {
    if (!state.players[pId]) continue;
    for (const r of RESOURCES) {
      claimPlayerResource(state, pId, r, events, true);
    }
  }
}

export function pruneUnaffordableOffers(state: GameState, events: GameEvent[]): void {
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

export function advanceTurn(state: GameState, events: GameEvent[]): void {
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

export function validateTradeBundles(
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
