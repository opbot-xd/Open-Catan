import {
  BUILDING_COSTS,
  getBoardConfig,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { emptyResourceCounts } from '../rules/stateFactory.js';
import type {
  ClientGameState,
  DevCardType,
  GameEvent,
  Resource,
  ResourceCounts,
  TradeOffer,
} from '../types.js';

export interface PlayerCardBelief {
  /** Expected number of each resource currently held by this player (sums to resourceCount). */
  expected: ResourceCounts;
  /** Guaranteed lower bound on each resource held by this player. */
  min: ResourceCounts;
  /** Guaranteed upper bound on each resource held by this player. */
  max: ResourceCounts;
  /** Turn numbers on which unplayed dev cards were bought (oldest first). */
  unplayedDevTurns: number[];
}

export interface CardTrackerState {
  beliefs: Record<string, PlayerCardBelief>;
  knownOffers: Record<string, TradeOffer>;
  lastObservedVersion: number;
}

function makeEmptyBelief(): PlayerCardBelief {
  return {
    expected: emptyResourceCounts(),
    min: emptyResourceCounts(),
    max: emptyResourceCounts(),
    unplayedDevTurns: [],
  };
}

export function createCardTracker(): CardTrackerState {
  return {
    beliefs: {},
    knownOffers: {},
    lastObservedVersion: -1,
  };
}

function ensureBelief(tracker: CardTrackerState, playerId: string): PlayerCardBelief {
  let b = tracker.beliefs[playerId];
  if (!b) {
    b = makeEmptyBelief();
    tracker.beliefs[playerId] = b;
  }
  return b;
}

function applyExactDelta(
  belief: PlayerCardBelief,
  res: Resource,
  delta: number,
): void {
  if (delta === 0) return;
  if (delta > 0) {
    belief.expected[res] += delta;
    belief.min[res] += delta;
    belief.max[res] += delta;
  } else {
    const spend = -delta;
    belief.expected[res] = Math.max(0, belief.expected[res] - spend);
    belief.min[res] = Math.max(0, belief.min[res] - spend);
    belief.max[res] = Math.max(0, belief.max[res] - spend);
  }
}

function applyExactCost(
  belief: PlayerCardBelief,
  cost: Partial<ResourceCounts>,
): void {
  for (const r of RESOURCES) {
    const amt = cost[r] ?? 0;
    if (amt > 0) applyExactDelta(belief, r, -amt);
  }
}

function applyExactBundle(
  belief: PlayerCardBelief,
  bundle: Partial<ResourceCounts>,
  sign: 1 | -1,
): void {
  for (const r of RESOURCES) {
    const amt = bundle[r] ?? 0;
    if (amt > 0) applyExactDelta(belief, r, sign * amt);
  }
}

function sumExpected(counts: ResourceCounts): number {
  let s = 0;
  for (const r of RESOURCES) s += counts[r];
  return s;
}

/**
 * Updates exact & probabilistic card beliefs from a batch of REDACTED GameEvents
 * (zero hidden-info cheating: only sees what `state.self.id` is allowed to see).
 */
export function observeBotEvents(
  tracker: CardTrackerState,
  state: ClientGameState,
  redactedEvents: readonly GameEvent[],
): void {
  const selfId = state.self?.id ?? null;
  if (state.stateVersion <= tracker.lastObservedVersion && redactedEvents.length === 0) {
    return;
  }

  for (const pId of Object.keys(state.players)) {
    ensureBelief(tracker, pId);
  }
  for (const offer of state.tradeOffers) {
    tracker.knownOffers[offer.id] = offer;
  }

  for (const ev of redactedEvents) {
    switch (ev.type) {
      case 'gameStarted': {
        tracker.beliefs = {};
        tracker.knownOffers = {};
        for (const pId of Object.keys(state.players)) {
          ensureBelief(tracker, pId);
        }
        break;
      }

      case 'setupSettlementPlaced': {
        const b = ensureBelief(tracker, ev.playerId);
        if (ev.granted) {
          applyExactBundle(b, ev.granted, 1);
        }
        break;
      }

      case 'resourceClaimed': {
        const b = ensureBelief(tracker, ev.playerId);
        applyExactDelta(b, ev.resource, ev.amount);
        break;
      }

      case 'roadBuilt': {
        if (!ev.free) {
          applyExactCost(ensureBelief(tracker, ev.playerId), BUILDING_COSTS.road);
        }
        break;
      }

      case 'settlementBuilt': {
        applyExactCost(ensureBelief(tracker, ev.playerId), BUILDING_COSTS.settlement);
        break;
      }

      case 'cityBuilt': {
        applyExactCost(ensureBelief(tracker, ev.playerId), BUILDING_COSTS.city);
        break;
      }

      case 'devCardBought': {
        const b = ensureBelief(tracker, ev.playerId);
        applyExactCost(b, BUILDING_COSTS.devCard);
        b.unplayedDevTurns.push(state.turnNumber);
        break;
      }

      case 'devCardPlayed': {
        const b = ensureBelief(tracker, ev.playerId);
        // Remove the oldest playable dev card (bought before this turn if available)
        const oldIdx = b.unplayedDevTurns.findIndex((t) => t < state.turnNumber);
        if (oldIdx !== -1) b.unplayedDevTurns.splice(oldIdx, 1);
        else if (b.unplayedDevTurns.length > 0) b.unplayedDevTurns.shift();
        break;
      }

      case 'yearOfPlentyTaken': {
        const b = ensureBelief(tracker, ev.playerId);
        for (const r of ev.resources) {
          applyExactDelta(b, r, 1);
        }
        break;
      }

      case 'monopolyClaimed': {
        // Monopoly strips 100% of `ev.resource` from EVERY other player!
        for (const pId of Object.keys(state.players)) {
          const b = ensureBelief(tracker, pId);
          if (pId === ev.playerId) {
            applyExactDelta(b, ev.resource, ev.totalTaken);
          } else {
            b.expected[ev.resource] = 0;
            b.min[ev.resource] = 0;
            b.max[ev.resource] = 0;
          }
        }
        break;
      }

      case 'maritimeTraded': {
        const b = ensureBelief(tracker, ev.playerId);
        applyExactDelta(b, ev.giveResource, -ev.giveAmount);
        applyExactDelta(b, ev.getResource, 1);
        break;
      }

      case 'tradeOffered': {
        tracker.knownOffers[ev.offer.id] = ev.offer;
        break;
      }

      case 'tradeAccepted': {
        const offer = tracker.knownOffers[ev.offerId];
        if (offer) {
          const fromB = ensureBelief(tracker, ev.fromPlayerId);
          const toB = ensureBelief(tracker, ev.toPlayerId);
          applyExactBundle(fromB, offer.give, -1);
          applyExactBundle(fromB, offer.get, 1);
          applyExactBundle(toB, offer.give, 1);
          applyExactBundle(toB, offer.get, -1);
          delete tracker.knownOffers[ev.offerId];
        }
        break;
      }

      case 'tradeCancelled': {
        delete tracker.knownOffers[ev.offerId];
        break;
      }

      case 'cardsDiscarded': {
        const b = ensureBelief(tracker, ev.playerId);
        if (ev.resources) {
          applyExactBundle(b, ev.resources, -1);
        } else {
          const totalBefore = sumExpected(b.expected);
          const remainingCount = state.players[ev.playerId]?.resourceCount ?? Math.max(0, totalBefore - ev.count);
          if (totalBefore > 0 && ev.count > 0) {
            // Players slightly prefer discarding abundant/duplicate resources
            const weights: ResourceCounts = emptyResourceCounts();
            let weightSum = 0;
            for (const r of RESOURCES) {
              const w = b.expected[r] * (1 + 0.12 * Math.max(0, b.expected[r] - 1));
              weights[r] = w;
              weightSum += w;
            }
            for (const r of RESOURCES) {
              const expDrop = weightSum > 0 ? ev.count * (weights[r] / weightSum) : 0;
              b.expected[r] = Math.max(0, b.expected[r] - expDrop);
              b.min[r] = Math.max(0, b.min[r] - ev.count);
              b.max[r] = Math.min(b.max[r], remainingCount);
            }
          } else {
            for (const r of RESOURCES) {
              b.min[r] = 0;
              b.max[r] = remainingCount;
            }
          }
        }
        break;
      }

      case 'cardStolen': {
        const victimB = ensureBelief(tracker, ev.victimId);
        const thiefB = ensureBelief(tracker, ev.thiefId);
        if (ev.resource) {
          // Exact update when bot is thief or victim
          applyExactDelta(victimB, ev.resource, -1);
          applyExactDelta(thiefB, ev.resource, 1);
        } else {
          // Hidden third-party steal: Bayesian probability transfer + exact bound update!
          const victimTotal = sumExpected(victimB.expected);
          const possibleRes = RESOURCES.filter((r) => victimB.max[r] > 0);
          if (possibleRes.length === 1) {
            // Victim only had 1 possible resource type -> STILL 100% EXACT!
            const sole = possibleRes[0];
            applyExactDelta(victimB, sole, -1);
            applyExactDelta(thiefB, sole, 1);
          } else {
            for (const r of RESOURCES) {
              if (victimB.max[r] <= 0) continue;
              const prob =
                victimTotal > 0
                  ? victimB.expected[r] / victimTotal
                  : 1 / Math.max(1, possibleRes.length);
              victimB.expected[r] = Math.max(0, victimB.expected[r] - prob);
              thiefB.expected[r] += prob;
              victimB.min[r] = Math.max(0, victimB.min[r] - 1);
              thiefB.max[r] += 1;
            }
          }
        }
        break;
      }

      default:
        break;
    }
  }

  reconcileTrackerWithPublicState(tracker, state, selfId);
  tracker.lastObservedVersion = state.stateVersion;
}

/**
 * Constraint propagation + Sinkhorn matrix reconciliation against:
 * 1. Exact `self.resources`
 * 2. Exact `player.resourceCount` for every opponent
 * 3. Exact `oppPool[r] = bankInitial - state.bank[r] - self.resources[r]` (when no unclaimed pending cards exist)
 */
export function reconcileTrackerWithPublicState(
  tracker: CardTrackerState,
  state: ClientGameState,
  selfId: string | null = state.self?.id ?? null,
): void {
  const playerIds = Object.keys(state.players);
  const oppIds: string[] = [];

  for (const pId of playerIds) {
    const p = state.players[pId];
    const b = ensureBelief(tracker, pId);

    // Sync dev card tracker length if out of sync (e.g. after restart)
    while (b.unplayedDevTurns.length < p.devCardCount) {
      b.unplayedDevTurns.push(Math.max(1, state.turnNumber - 1));
    }
    while (b.unplayedDevTurns.length > p.devCardCount) {
      b.unplayedDevTurns.shift();
    }

    if (pId === selfId && state.self) {
      for (const r of RESOURCES) {
        b.expected[r] = state.self.resources[r];
        b.min[r] = state.self.resources[r];
        b.max[r] = state.self.resources[r];
      }
      continue;
    }

    oppIds.push(pId);
    if (p.resourceCount === 0) {
      for (const r of RESOURCES) {
        b.expected[r] = 0;
        b.min[r] = 0;
        b.max[r] = 0;
      }
    } else {
      for (const r of RESOURCES) {
        b.min[r] = Math.max(0, Math.min(b.min[r], p.resourceCount));
        b.max[r] = Math.max(b.min[r], Math.min(b.max[r], p.resourceCount));
      }
    }
  }

  if (oppIds.length === 0) return;

  // Compute public opponent resource pool from bank stock
  const bankInit = getBoardConfig(state.settings.boardSize).bankInitialCount;
  const selfRes = state.self?.resources ?? emptyResourceCounts();
  const totalPendingClaims = Object.values(state.players).reduce(
    (sum, p) => sum + p.pendingClaimCount,
    0,
  );
  const exactPoolKnown = totalPendingClaims === 0;
  const oppPool: ResourceCounts = emptyResourceCounts();
  for (const r of RESOURCES) {
    oppPool[r] = Math.max(0, bankInit - state.bank[r] - selfRes[r]);
  }

  // If a player's bounds were never initialized (e.g., server restart mid-game), widen max bounds safely
  for (const pId of oppIds) {
    const p = state.players[pId];
    const b = tracker.beliefs[pId];
    const maxSum = RESOURCES.reduce((s, r) => s + b.max[r], 0);
    if (maxSum < p.resourceCount) {
      for (const r of RESOURCES) {
        b.max[r] = Math.min(p.resourceCount, oppPool[r]);
      }
    }
    const minSum = RESOURCES.reduce((s, r) => s + b.min[r], 0);
    if (minSum > p.resourceCount) {
      for (const r of RESOURCES) {
        b.min[r] = 0;
      }
    }
  }

  // Fixed-point exact bound propagation (solves deterministic deductions automatically!)
  for (let iter = 0; iter < 6; iter++) {
    let changed = false;

    for (const r of RESOURCES) {
      if (exactPoolKnown) {
        if (oppPool[r] === 0) {
          for (const pId of oppIds) {
            const b = tracker.beliefs[pId];
            if (b.max[r] !== 0 || b.min[r] !== 0 || b.expected[r] !== 0) {
              b.max[r] = 0;
              b.min[r] = 0;
              b.expected[r] = 0;
              changed = true;
            }
          }
          continue;
        }

        const colMaxSum = oppIds.reduce((s, id) => s + tracker.beliefs[id].max[r], 0);
        const colMinSum = oppIds.reduce((s, id) => s + tracker.beliefs[id].min[r], 0);
        for (const pId of oppIds) {
          const b = tracker.beliefs[pId];
          const othersMax = colMaxSum - b.max[r];
          const othersMin = colMinSum - b.min[r];
          const newMin = Math.max(b.min[r], oppPool[r] - othersMax);
          const newMax = Math.min(b.max[r], Math.max(0, oppPool[r] - othersMin));
          if (newMin <= newMax) {
            if (newMin !== b.min[r]) {
              b.min[r] = newMin;
              changed = true;
            }
            if (newMax !== b.max[r]) {
              b.max[r] = newMax;
              changed = true;
            }
          }
        }
      }
    }

    for (const pId of oppIds) {
      const p = state.players[pId];
      const b = tracker.beliefs[pId];
      const rowMaxSum = RESOURCES.reduce((s, r) => s + b.max[r], 0);
      const rowMinSum = RESOURCES.reduce((s, r) => s + b.min[r], 0);
      for (const r of RESOURCES) {
        const othersMax = rowMaxSum - b.max[r];
        const othersMin = rowMinSum - b.min[r];
        const newMin = Math.max(b.min[r], p.resourceCount - othersMax);
        const newMax = Math.min(b.max[r], Math.max(0, p.resourceCount - othersMin));
        if (newMin <= newMax) {
          if (newMin !== b.min[r]) {
            b.min[r] = newMin;
            changed = true;
          }
          if (newMax !== b.max[r]) {
            b.max[r] = newMax;
            changed = true;
          }
        }
      }
    }

    if (!changed) break;
  }

  // Initialize any zero-expected unknowns using production priors before Sinkhorn projection
  for (const pId of oppIds) {
    const p = state.players[pId];
    const b = tracker.beliefs[pId];
    for (const r of RESOURCES) {
      if (b.min[r] === b.max[r]) {
        b.expected[r] = b.min[r];
      } else {
        b.expected[r] = Math.max(b.min[r], Math.min(b.max[r], b.expected[r]));
      }
    }
    const expSum = sumExpected(b.expected);
    if (p.resourceCount > 0 && expSum < 1e-6) {
      // Seed prior from the player's board production (only for resources with max > 0)
      let priorTotal = 0;
      const prior = emptyResourceCounts();
      for (const vId of [...p.pieces.settlements, ...p.pieces.cities]) {
        const mult = p.pieces.cities.includes(vId) ? 2 : 1;
        for (const hId of state.board.vertexToHexes[vId] ?? []) {
          const hex = state.board.hexes[hId];
          const res = hex ? TERRAIN_TO_RESOURCE[hex.terrain] : null;
          if (res && b.max[res] > 0) {
            prior[res] += mult;
            priorTotal += mult;
          }
        }
      }
      for (const r of RESOURCES) {
        if (b.max[r] <= 0) {
          b.expected[r] = 0;
        } else if (priorTotal > 0) {
          b.expected[r] = Math.min(b.max[r], p.resourceCount * (prior[r] / priorTotal));
        } else {
          b.expected[r] = Math.min(b.max[r], p.resourceCount / RESOURCES.length);
        }
      }
    }
  }

  // Iterative Proportional Fitting (Sinkhorn) preserving [min, max] bounds
  for (let iter = 0; iter < 10; iter++) {
    // 1. Scale each opponent row to match exact p.resourceCount
    for (const pId of oppIds) {
      const p = state.players[pId];
      const b = tracker.beliefs[pId];
      const fixedSum = RESOURCES.reduce((s, r) => s + b.min[r], 0);
      const targetFree = Math.max(0, p.resourceCount - fixedSum);
      const freeVals: ResourceCounts = emptyResourceCounts();
      let freeSum = 0;
      for (const r of RESOURCES) {
        const cap = Math.max(0, b.max[r] - b.min[r]);
        freeVals[r] = Math.max(0, Math.min(cap, b.expected[r] - b.min[r]));
        freeSum += freeVals[r];
      }
      if (targetFree <= 1e-6) {
        for (const r of RESOURCES) b.expected[r] = b.min[r];
      } else if (freeSum > 1e-6) {
        const scale = targetFree / freeSum;
        for (const r of RESOURCES) {
          const cap = Math.max(0, b.max[r] - b.min[r]);
          b.expected[r] = b.min[r] + Math.min(cap, freeVals[r] * scale);
        }
      } else {
        const capsSum = RESOURCES.reduce((s, r) => s + Math.max(0, b.max[r] - b.min[r]), 0);
        if (capsSum > 0) {
          for (const r of RESOURCES) {
            const cap = Math.max(0, b.max[r] - b.min[r]);
            b.expected[r] = b.min[r] + targetFree * (cap / capsSum);
          }
        }
      }
    }

    // 2. Scale each resource column to match exact oppPool[r]
    if (exactPoolKnown) {
      for (const r of RESOURCES) {
        const fixedCol = oppIds.reduce((s, id) => s + tracker.beliefs[id].min[r], 0);
        const targetFree = Math.max(0, oppPool[r] - fixedCol);
        let freeSum = 0;
        const freeCol: Record<string, number> = {};
        for (const pId of oppIds) {
          const b = tracker.beliefs[pId];
          const cap = Math.max(0, b.max[r] - b.min[r]);
          freeCol[pId] = Math.max(0, Math.min(cap, b.expected[r] - b.min[r]));
          freeSum += freeCol[pId];
        }
        if (targetFree <= 1e-6) {
          for (const pId of oppIds) tracker.beliefs[pId].expected[r] = tracker.beliefs[pId].min[r];
        } else if (freeSum > 1e-6) {
          const scale = targetFree / freeSum;
          for (const pId of oppIds) {
            const b = tracker.beliefs[pId];
            const cap = Math.max(0, b.max[r] - b.min[r]);
            b.expected[r] = b.min[r] + Math.min(cap, freeCol[pId] * scale);
          }
        }
      }
    }
  }
}

export function getExpectedOpponentResource(
  tracker: CardTrackerState,
  playerId: string,
  resource: Resource,
): number {
  return tracker.beliefs[playerId]?.expected[resource] ?? 0;
}

export function getProbOpponentHasResource(
  tracker: CardTrackerState,
  playerId: string,
  resource: Resource,
): number {
  const b = tracker.beliefs[playerId];
  if (!b) return 0;
  if (b.min[resource] >= 1) return 1;
  if (b.max[resource] <= 0) return 0;
  return Math.min(1, Math.max(0, b.expected[resource]));
}

export function getStealDistribution(
  tracker: CardTrackerState,
  victimId: string,
): ResourceCounts {
  const b = tracker.beliefs[victimId];
  const dist = emptyResourceCounts();
  if (!b) return dist;
  const total = sumExpected(b.expected);
  if (total <= 1e-6) return dist;
  for (const r of RESOURCES) {
    dist[r] = b.expected[r] / total;
  }
  return dist;
}

/**
 * Estimates how many hidden Victory Point dev cards an opponent likely holds
 * based on how many turns their unplayed dev cards have sat idle.
 */
export function estimateOpponentHiddenVP(
  tracker: CardTrackerState,
  state: ClientGameState,
  playerId: string,
): number {
  const p = state.players[playerId];
  if (!p || p.devCardCount === 0) return 0;
  const b = tracker.beliefs[playerId];
  const turns = b?.unplayedDevTurns ?? [];

  // Base VP ratio in Catan deck (~5/25 = 0.20 standard, 5/34 = 0.15 large)
  const baseProb = state.settings.boardSize === 'standard' ? 0.2 : 0.15;
  let expectedVP = 0;

  for (let i = 0; i < p.devCardCount; i++) {
    const boughtTurn = turns[i] ?? state.turnNumber;
    const age = Math.max(0, state.turnNumber - boughtTurn);
    // Cards held unplayed for many turns are much more likely to be VP cards!
    let prob = baseProb;
    if (age >= 6) prob = 0.65;
    else if (age >= 4) prob = 0.48;
    else if (age >= 2) prob = 0.30;
    expectedVP += prob;
  }

  return Math.min(5, expectedVP);
}

/**
 * Computes the EXACT counts of each dev card type still unseen by `botId`
 * (remaining in devDeck + held face-down by opponents), using 100% public info:
 * totalDeckComposition - selfHeld - selfPlayed - sum(opponentsPlayed).
 */
export function getUnseenDevCounts(
  state: ClientGameState,
  botId: string,
): Record<DevCardType, number> {
  const comp = getBoardConfig(state.settings.boardSize).devDeckComposition;
  const counts: Record<DevCardType, number> = {
    knight: comp.knight,
    vp: comp.vp,
    roadBuilding: comp.roadBuilding,
    yearOfPlenty: comp.yearOfPlenty,
    monopoly: comp.monopoly,
  };

  // Subtract bot's own held dev cards
  if (state.self && state.self.id === botId) {
    for (const c of state.self.devCards) {
      counts[c.type] = Math.max(0, counts[c.type] - 1);
    }
  }

  // Subtract ALL publicly played non-VP dev cards across all players
  for (const p of Object.values(state.players)) {
    counts.knight = Math.max(0, counts.knight - (p.playedDevCards?.knight ?? p.playedKnights ?? 0));
    counts.roadBuilding = Math.max(0, counts.roadBuilding - (p.playedDevCards?.roadBuilding ?? 0));
    counts.yearOfPlenty = Math.max(0, counts.yearOfPlenty - (p.playedDevCards?.yearOfPlenty ?? 0));
    counts.monopoly = Math.max(0, counts.monopoly - (p.playedDevCards?.monopoly ?? 0));
  }

  return counts;
}

/**
 * Computes the exact upper bound on an opponent's possible VP right now,
 * accounting for how many VP cards could still exist in the unseen pile.
 */
export function getOpponentMaxPossibleVP(
  state: ClientGameState,
  oppId: string,
  botId: string,
): number {
  const opp = state.players[oppId];
  if (!opp) return 0;
  let pubVP = opp.pieces.settlements.length + opp.pieces.cities.length * 2;
  if (state.longestRoadHolder === oppId) pubVP += 2;
  if (state.largestArmyHolder === oppId) pubVP += 2;
  const unseenVPs = getUnseenDevCounts(state, botId).vp;
  return pubVP + Math.min(opp.devCardCount, unseenVPs);
}

/**
 * Estimates which resources an opponent is immediately missing to build a City or Settlement
 * (so we know what to block with the Robber and what NOT to trade them!).
 */
export function getOpponentUrgentNeeds(
  tracker: CardTrackerState,
  state: ClientGameState,
  playerId: string,
): ResourceCounts {
  const p = state.players[playerId];
  const needs = emptyResourceCounts();
  const b = tracker.beliefs[playerId];
  if (!p || !b) return needs;

  // Check how close opponent is to a City (3 ore, 2 grain)
  if (p.pieces.settlements.length > 0 && p.pieces.cities.length < 4) {
    const missingOre = Math.max(0, 3 - b.expected.ore);
    const missingGrain = Math.max(0, 2 - b.expected.grain);
    const totalMiss = missingOre + missingGrain;
    if (totalMiss > 0 && totalMiss <= 2.2) {
      const weight = 3.0 - totalMiss;
      needs.ore += missingOre * weight;
      needs.grain += missingGrain * weight;
    }
  }

  // Check how close opponent is to a Settlement (1L, 1B, 1W, 1G)
  if (p.pieces.settlements.length < 5) {
    const mL = Math.max(0, 1 - b.expected.lumber);
    const mB = Math.max(0, 1 - b.expected.brick);
    const mW = Math.max(0, 1 - b.expected.wool);
    const mG = Math.max(0, 1 - b.expected.grain);
    const totalMiss = mL + mB + mW + mG;
    if (totalMiss > 0 && totalMiss <= 1.8) {
      const weight = 2.4 - totalMiss;
      needs.lumber += mL * weight;
      needs.brick += mB * weight;
      needs.wool += mW * weight;
      needs.grain += mG * weight;
    }
  }

  return needs;
}
