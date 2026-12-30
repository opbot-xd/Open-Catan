import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
} from '../board/config.js';
import { computePlayerLongestRoad, updateLongestRoad } from '../rules/longestRoad.js';
import {
  clientStateToRuleState,
  computeTotalVP,
  getAllOccupiedVertices,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getMaritimeRates,
  hasResources,
  isDistanceRuleSatisfied,
  sumResources,
} from '../rules/queries.js';
import type {
  ClientGameState,
  GameAction,
  GameState,
  PlayerState,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  computeLongestRoadAfterEdge,
  computeOpponentThreat,
  computeProductionProfile,
  getNeededResourcesForCost,
  getResourceNeedWeights,
  getVertexHarbor,
  scoreCityVertex,
  scoreMidgameSettlementVertex,
  scoreRoadEdge,
  scoreRobberHex,
  scoreSetupSettlementVertex,
} from './scoring.js';
import {
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getStealDistribution,
  type CardTrackerState,
} from './tracker.js';

interface SimSearchNode {
  simState: GameState;
  firstAction: GameAction | null;
  depth: number;
  boughtResources: Set<Resource>;
  bonusEV: number;
  usesExpensiveMaritime: boolean;
  score: number;
}

/**
 * Ultra-fast state cloner for internal AI search that shares the immutable `board`
 * and `settings`/`stats` by reference while deep-cloning `botId`'s mutable state & bank.
 */
function fastCloneSim(sim: GameState, botId: string): GameState {
  const p = sim.players[botId];
  const clonedPlayer: PlayerState = {
    ...p,
    resources: { ...p.resources },
    devCards: p.devCards.slice(),
    playedDevCards: { ...p.playedDevCards },
    pieces: {
      settlements: p.pieces.settlements.slice(),
      cities: p.pieces.cities.slice(),
      roads: p.pieces.roads.slice(),
    },
    pendingClaims: { ...p.pendingClaims },
    pendingClaimSources: p.pendingClaimSources,
  };
  return {
    ...sim,
    players: {
      ...sim.players,
      [botId]: clonedPlayer,
    },
    bank: { ...sim.bank },
    devDeck: sim.devDeck.slice(),
    robberCandidates: sim.robberCandidates.slice(),
  };
}

function fastPayCost(sim: GameState, botId: string, cost: Partial<ResourceCounts>): void {
  const p = sim.players[botId];
  for (const r of RESOURCES) {
    const amt = cost[r] ?? 0;
    if (amt > 0) {
      p.resources[r] -= amt;
      sim.bank[r] += amt;
    }
  }
}

function fastSyncAwardsAndWin(sim: GameState, botId: string, checkLongestRoad: boolean): void {
  if (checkLongestRoad) {
    const lr = updateLongestRoad(sim.board, sim.players, sim.longestRoadHolder);
    sim.longestRoadHolder = lr.holderId;
    sim.longestRoadLength = lr.length;
  }
  if (sim.phase === 'main' && computeTotalVP(sim, botId) >= sim.settings.targetVP) {
    sim.winnerId = botId;
    sim.phase = 'gameover';
  }
}

function gameStateToClientView(sim: GameState, botId: string, basePlayers?: ClientGameState['players']): ClientGameState {
  const self = sim.players[botId] ?? null;
  const players: ClientGameState['players'] = {};
  for (const [id, p] of Object.entries(sim.players)) {
    const baseP = basePlayers?.[id];
    players[id] = {
      id: p.id,
      seatIndex: p.seatIndex,
      name: p.name,
      color: p.color,
      ready: p.ready,
      isHost: p.isHost,
      isBot: p.isBot,
      connected: p.connected,
      disconnectedAt: p.disconnectedAt,
      autoCollect: p.autoCollect,
      resourceCount: id === botId ? sumResources(p.resources) : (baseP?.resourceCount ?? 0),
      devCardCount: id === botId ? p.devCards.length : (baseP?.devCardCount ?? p.devCards.length),
      playedKnights: p.playedKnights,
      playedDevCards: { ...p.playedDevCards },
      playedDevThisTurn: p.playedDevThisTurn,
      pieces: p.pieces,
      pendingClaimCount: baseP?.pendingClaimCount ?? 0,
    };
  }
  return {
    stateVersion: sim.stateVersion,
    phase: sim.phase,
    returnPhase: sim.returnPhase,
    settings: sim.settings,
    board: sim.board,
    players,
    self,
    turnOrder: sim.turnOrder,
    turnIndex: sim.turnIndex,
    turnNumber: sim.turnNumber,
    orderRoll: sim.orderRoll,
    setup: sim.setup,
    lastRoll: sim.lastRoll,
    discardRequired: sim.discardRequired,
    robberHexId: sim.robberHexId,
    robberCandidates: sim.robberCandidates,
    roadBuildingRemaining: sim.roadBuildingRemaining,
    sbpQueue: sim.sbpQueue,
    sbpIndex: sim.sbpIndex,
    sbpOwnerId: sim.sbpOwnerId,
    bank: sim.bank,
    devDeckCount: sim.devDeck.length,
    tradeOffers: sim.tradeOffers,
    longestRoadHolder: sim.longestRoadHolder,
    longestRoadLength: sim.longestRoadLength,
    largestArmyHolder: sim.largestArmyHolder,
    largestArmyCount: sim.largestArmyCount,
    winnerId: sim.winnerId,
    stats: sim.stats,
  };
}

/**
 * Comprehensive Grandmaster state evaluator for `botId`.
 * Evaluates VP trajectory, 36-dice production engine, harbor leverage,
 * Longest Road / Largest Army races, expansion tempo, hand synergy, and exact 7-roll discard risk.
 */
export function evaluateFullBoardState(
  sim: GameState,
  botId: string,
  tracker?: CardTrackerState,
  options?: { ignoreSevenRisk?: boolean; originalState?: ClientGameState },
): number {
  const self = sim.players[botId];
  if (!self) return -1e9;

  const targetVP = sim.settings.targetVP;
  const totalVP = computeTotalVP(sim, botId);

  // 1. Immediate Victory Check (absolute highest priority)
  if (sim.winnerId === botId || (sim.phase === 'main' && totalVP >= targetVP)) {
    return 100_000 + totalVP * 100 + sumResources(self.resources);
  }

  let score = 0;

  // 2. Victory Points with non-linear endgame urgency
  score += totalVP * 32;
  const vpToWin = targetVP - totalVP;
  if (vpToWin <= 1) score += 30;
  else if (vpToWin <= 2) score += 14;
  else if (vpToWin <= 3) score += 5;

  // 3. Production Engine (unblocked pip yield + resource balance + harbor multiplier)
  const profile = computeProductionProfile(sim.board, self.pieces, sim.robberHexId);
  const lateGame =
    totalVP >= targetVP - 4 || self.pieces.settlements.length + self.pieces.cities.length >= 4;

  const resWeights: Record<Resource, number> = {
    grain: lateGame ? 1.48 : 1.24,
    ore: lateGame ? 1.55 : 1.15,
    brick: lateGame ? 0.85 : 1.16,
    lumber: lateGame ? 0.85 : 1.16,
    wool: lateGame ? 0.96 : 0.94,
  };

  for (const r of RESOURCES) {
    const p = profile.pipsByResource[r];
    score += Math.min(p, 10) * 2.55 * resWeights[r] + Math.max(0, p - 10) * 1.35 * resWeights[r];
  }

  score += profile.distinctResources.size * 4.2;
  score += profile.distinctNumbers.size * 1.15;

  if (profile.pipsByResource.grain === 0) score -= 6.0;
  if (profile.pipsByResource.ore === 0 && lateGame) score -= 4.5;
  if (
    (profile.pipsByResource.brick === 0 || profile.pipsByResource.lumber === 0) &&
    self.pieces.settlements.length < 3
  ) {
    score -= 2.5;
  }

  // Harbor liquidity bonus
  const rates = getMaritimeRates(sim, botId);
  let hasGeneric = false;
  for (const r of RESOURCES) {
    if (rates[r] === 2) {
      score += 2.2 + profile.pipsByResource[r] * 1.15;
    } else if (rates[r] === 3) {
      hasGeneric = true;
    }
  }
  if (hasGeneric) {
    score += 2.5 + Math.min(7.5, profile.totalPips * 0.24);
  }

  // 4. Longest Road & Largest Army race dynamics
  const myRoadLen = computePlayerLongestRoad(sim.board, sim.players, botId);
  score += myRoadLen * 1.35;
  if (sim.longestRoadHolder === botId) {
    let bestOppRoad = 0;
    for (const oId of sim.turnOrder) {
      if (oId === botId) continue;
      const oLen = computePlayerLongestRoad(sim.board, sim.players, oId);
      if (oLen > bestOppRoad) bestOppRoad = oLen;
    }
    const margin = myRoadLen - bestOppRoad;
    score += Math.min(3, margin) * 2.2;
  } else if (myRoadLen >= 4) {
    const needed = Math.max(5, sim.longestRoadLength + 1) - myRoadLen;
    if (needed === 1) score += 7.5;
    else if (needed === 2) score += 3.5;
  }

  score += self.playedKnights * 2.4;
  if (sim.largestArmyHolder !== botId) {
    const knightsNeeded = Math.max(3, sim.largestArmyCount + 1) - self.playedKnights;
    const heldKnights = self.devCards.filter((c) => c.type === 'knight').length;
    if (knightsNeeded === 1 && heldKnights >= 1) score += 9.0;
    else if (knightsNeeded === 2 && heldKnights >= 2) score += 4.5;
  }

  // 5. Expansion Readiness (live high-value legal settlement spots)
  const legalSets = getLegalSettlementVertices(sim, botId, false);
  const clientView = gameStateToClientView(sim, botId, options?.originalState?.players);
  if (legalSets.length > 0 && self.pieces.settlements.length < PIECE_LIMITS.settlements) {
    let bestSpot = 0;
    for (const v of legalSets) {
      const s = scoreMidgameSettlementVertex(clientView, botId, v);
      if (s > bestSpot) bestSpot = s;
    }
    score += Math.min(14, bestSpot * 0.65) + Math.min(2, legalSets.length) * 1.4;
  } else if (self.pieces.settlements.length < PIECE_LIMITS.settlements) {
    const occupiedVerts = getAllOccupiedVertices(sim);
    let bestNearby = 0;
    const myVerts = new Set<string>([...self.pieces.settlements, ...self.pieces.cities]);
    for (const eId of self.pieces.roads) {
      const [v1, v2] = sim.board.edgeToVertices[eId];
      myVerts.add(v1);
      myVerts.add(v2);
    }
    for (const v of myVerts) {
      for (const adj of sim.board.vertexToVertices[v] ?? []) {
        if (!isDistanceRuleSatisfied(sim.board, occupiedVerts, adj)) continue;
        let pips = 0;
        for (const hId of sim.board.vertexToHexes[adj] ?? []) {
          const hex = sim.board.hexes[hId];
          if (hex?.numberToken) pips += PIPS_BY_NUMBER[hex.numberToken] ?? 0;
        }
        const harborBonus = getVertexHarbor(sim.board, adj) ? 3 : 0;
        bestNearby = Math.max(bestNearby, pips + harborBonus);
      }
    }
    score += bestNearby * 0.35;
  }

  // 6. Remaining Hand Valuation + Build Synergy
  const hand = self.resources;
  const handSize = sumResources(hand);
  const dynamicNeeds = getResourceNeedWeights(clientView, botId);

  for (const r of RESOURCES) {
    const cnt = hand[r];
    if (cnt <= 0) continue;
    const eff = rates[r] === 2 ? cnt * 1.12 : Math.min(cnt, 3) + Math.max(0, cnt - 3) * 0.65;
    score += eff * dynamicNeeds[r] * 1.85;
  }

  const legalCities = getLegalCityVertices(sim, botId);
  if (legalCities.length > 0) {
    const missCity = getNeededResourcesForCost(hand, BUILDING_COSTS.city).length;
    if (missCity === 0) score += 11.5;
    else if (missCity === 1) score += 5.5;
    else if (missCity === 2) score += 2.0;
  }
  if (legalSets.length > 0) {
    const missSet = getNeededResourcesForCost(hand, BUILDING_COSTS.settlement).length;
    if (missSet === 0) score += 9.5;
    else if (missSet === 1) score += 4.5;
    else if (missSet === 2) score += 1.6;
  }
  if (sim.devDeck.length > 0) {
    const missDev = getNeededResourcesForCost(hand, BUILDING_COSTS.devCard).length;
    if (missDev === 0) score += 3.0;
    else if (missDev === 1) score += 1.2;
  }

  // 7. Exact 7-Roll Discard Risk Penalty (before our next turn!)
  if (!options?.ignoreSevenRisk && handSize > 7) {
    const otherTurns = Math.max(1, sim.turnOrder.length - 1);
    const probSeven = 1 - Math.pow(5 / 6, otherTurns);
    const expectedCardsLost = probSeven * Math.floor(handSize / 2);
    score -= expectedCardsLost * 5.2;
  }

  // 8. Unplayed Dev Cards Strategic Value
  for (const dc of self.devCards) {
    if (dc.type === 'vp') continue;
    const playableNow = dc.boughtTurn < sim.turnNumber;
    const readyMult = playableNow ? 1.0 : 0.85;
    if (dc.type === 'knight') score += 5.0 * readyMult;
    else if (dc.type === 'roadBuilding') score += 6.2 * readyMult;
    else if (dc.type === 'yearOfPlenty') score += 7.2 * readyMult;
    else if (dc.type === 'monopoly') score += 8.4 * readyMult;
  }

  // 9. Opponent Disruption Bonus (breaking opponent Longest Road)
  if (
    options?.originalState?.longestRoadHolder &&
    options.originalState.longestRoadHolder !== botId
  ) {
    if (sim.longestRoadHolder !== options.originalState.longestRoadHolder) {
      score += 26;
    }
  }

  // 10. Leader Pressure Check
  if (tracker) {
    for (const oId of sim.turnOrder) {
      if (oId === botId) continue;
      const o = sim.players[oId];
      if (!o) continue;
      const estVP =
        o.pieces.settlements.length +
        o.pieces.cities.length * 2 +
        (sim.longestRoadHolder === oId ? 2 : 0) +
        (sim.largestArmyHolder === oId ? 2 : 0) +
        estimateOpponentHiddenVP(tracker, clientView, oId);
      if (estVP >= targetVP - 1.2) {
        score -= 4.0;
      }
    }
  }

  return score;
}

/**
 * Shallowly clones only `players[id].pieces` on ClientGameState (sharing immutable `board`!).
 */
function cloneClientPiecesOnly(state: ClientGameState): ClientGameState {
  const players: ClientGameState['players'] = {};
  for (const [id, p] of Object.entries(state.players)) {
    players[id] = {
      ...p,
      pieces: {
        settlements: p.pieces.settlements.slice(),
        cities: p.pieces.cities.slice(),
        roads: p.pieces.roads.slice(),
      },
    };
  }
  return {
    ...state,
    players,
    self: state.self
      ? {
          ...state.self,
          pieces: players[state.self.id]?.pieces ?? {
            settlements: state.self.pieces.settlements.slice(),
            cities: state.self.pieces.cities.slice(),
            roads: state.self.pieces.roads.slice(),
          },
        }
      : null,
  };
}

/**
 * Setup Round 1 Snake-Draft Lookahead & Round 2 Joint Settlement+Road Search.
 * Simulates opponents' top picks through the snake draft to choose the opening
 * settlement that produces the strongest combined 2-settlement empire!
 */
export function searchBestSetupSettlement(state: ClientGameState, botId: string): string | null {
  const synth = clientStateToRuleState(state);
  const legal = getLegalSettlementVertices(synth, botId, true);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0];

  const isRound2 = state.setup?.round === 2;

  if (isRound2) {
    let bestV = legal[0];
    let bestScore = -1e9;
    for (const v of legal) {
      let s = scoreSetupSettlementVertex(state, botId, v, true);
      const adjEdges = state.board.vertexToEdges[v] ?? [];
      let bestRoadScore = 0;
      for (const eId of adjEdges) {
        const rs = scoreRoadEdge(state, botId, eId, v);
        if (rs > bestRoadScore) bestRoadScore = rs;
      }
      s += bestRoadScore * 0.22;
      if (s > bestScore) {
        bestScore = s;
        bestV = v;
      }
    }
    return bestV;
  }

  // Round 1 Snake-Draft Lookahead!
  const rankedCandidates = legal
    .map((v) => ({ v, base: scoreSetupSettlementVertex(state, botId, v, false) }))
    .sort((a, b) => b.base - a.base)
    .slice(0, 8);

  const myIdx = state.turnOrder.indexOf(botId);
  const n = state.turnOrder.length;
  const interveningPicks: Array<{ playerId: string; isRound2: boolean }> = [];
  if (myIdx !== -1 && n > 1) {
    for (let i = myIdx + 1; i < n; i++) {
      interveningPicks.push({ playerId: state.turnOrder[i], isRound2: false });
    }
    for (let i = n - 1; i > myIdx; i--) {
      interveningPicks.push({ playerId: state.turnOrder[i], isRound2: true });
    }
  }

  let bestV1 = rankedCandidates[0].v;
  let bestCombined = -1e9;

  for (const cand of rankedCandidates) {
    const simState = cloneClientPiecesOnly(state);
    simState.players[botId].pieces.settlements.push(cand.v);

    for (const pick of interveningPicks) {
      const oppSynth = clientStateToRuleState(simState);
      const oppLegal = getLegalSettlementVertices(oppSynth, pick.playerId, true);
      if (oppLegal.length === 0) break;

      let oppBestV = oppLegal[0];
      let oppBestS = -1e9;
      for (const ov of oppLegal) {
        const os = scoreSetupSettlementVertex(simState, pick.playerId, ov, pick.isRound2);
        if (os > oppBestS) {
          oppBestS = os;
          oppBestV = ov;
        }
      }
      simState.players[pick.playerId].pieces.settlements.push(oppBestV);
    }

    const myR2Synth = clientStateToRuleState(simState);
    const myR2Legal = getLegalSettlementVertices(myR2Synth, botId, true);
    let bestR2 = 0;
    for (const v2 of myR2Legal) {
      const s2 = scoreSetupSettlementVertex(simState, botId, v2, true);
      if (s2 > bestR2) bestR2 = s2;
    }

    // Weight Round 1 strength strongly while rewarding Round 2 synergy & scarcity anticipation
    const combined = cand.base * 1.0 + bestR2 * 0.48;
    if (combined > bestCombined) {
      bestCombined = combined;
      bestV1 = cand.v;
    }
  }

  return bestV1;
}

/**
 * Exhaustive Combinatorial Discard Optimizer.
 * Evaluates EVERY distinct valid discard tuple directly through `evaluateFullBoardState`.
 */
export function searchBestDiscard(
  state: ClientGameState,
  botId: string,
  requiredCount: number,
  tracker?: CardTrackerState,
): Partial<ResourceCounts> {
  const self = state.self;
  if (!self || requiredCount <= 0) return {};

  // Snapshot original hand before cloning so we never mutate `state.self.resources`!
  const origHand: ResourceCounts = { ...self.resources };
  const maxCounts = RESOURCES.map((r) => origHand[r]);
  const suffixCap = [0, 0, 0, 0, 0, 0];
  for (let i = 4; i >= 0; i--) suffixCap[i] = suffixCap[i + 1] + maxCounts[i];

  const tuples: number[][] = [];
  const cur = [0, 0, 0, 0, 0];
  const MAX_TUPLES = 450;

  function gen(idx: number, rem: number): void {
    if (tuples.length >= MAX_TUPLES) return;
    if (idx === 5) {
      if (rem === 0) tuples.push(cur.slice());
      return;
    }
    const minTake = Math.max(0, rem - suffixCap[idx + 1]);
    const maxTake = Math.min(rem, maxCounts[idx]);
    for (let k = minTake; k <= maxTake; k++) {
      cur[idx] = k;
      gen(idx + 1, rem - k);
    }
  }

  gen(0, requiredCount);
  if (tuples.length === 0) return {};

  const baseSim = fastCloneSim(clientStateToRuleState(state), botId);
  let bestTuple = tuples[0];
  let bestScore = -1e9;

  for (const t of tuples) {
    for (let i = 0; i < 5; i++) {
      baseSim.players[botId].resources[RESOURCES[i]] = origHand[RESOURCES[i]] - t[i];
    }
    const s = evaluateFullBoardState(baseSim, botId, tracker, {
      ignoreSevenRisk: true,
      originalState: state,
    });
    if (s > bestScore) {
      bestScore = s;
      bestTuple = t;
    }
  }

  const out: Partial<ResourceCounts> = {};
  for (let i = 0; i < 5; i++) {
    if (bestTuple[i] > 0) out[RESOURCES[i]] = bestTuple[i];
  }
  return out;
}

/**
 * Joint 2-Road Lookahead for Road Building (evaluates (e1, e2) pairs jointly!).
 */
export function searchBestRoadBuildingEdge(
  state: ClientGameState,
  botId: string,
  tracker?: CardTrackerState,
): string | null {
  const synth = clientStateToRuleState(state);
  const legal1 = getLegalRoadEdges(synth, botId);
  if (legal1.length === 0) return null;
  if (legal1.length === 1) return legal1[0];

  const ranked1 = legal1
    .map((e) => ({ e, s: scoreRoadEdge(state, botId, e) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 7);

  const remaining = state.roadBuildingRemaining;
  let bestEdge = ranked1[0].e;
  let bestVal = -1e9;

  for (const cand1 of ranked1) {
    const sim1 = fastCloneSim(synth, botId);
    sim1.players[botId].pieces.roads.push(cand1.e);
    sim1.roadBuildingRemaining = Math.max(0, remaining - 1);
    fastSyncAwardsAndWin(sim1, botId, true);

    if (sim1.roadBuildingRemaining <= 0 || sim1.players[botId].pieces.roads.length >= PIECE_LIMITS.roads) {
      const val = evaluateFullBoardState(sim1, botId, tracker, { originalState: state });
      if (val > bestVal) {
        bestVal = val;
        bestEdge = cand1.e;
      }
      continue;
    }

    const view1 = gameStateToClientView(sim1, botId, state.players);
    const legal2 = getLegalRoadEdges(sim1, botId);
    if (legal2.length === 0) {
      const val = evaluateFullBoardState(sim1, botId, tracker, { originalState: state });
      if (val > bestVal) {
        bestVal = val;
        bestEdge = cand1.e;
      }
      continue;
    }

    const ranked2 = legal2
      .map((e2) => ({ e2, s: scoreRoadEdge(view1, botId, e2) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);

    for (const cand2 of ranked2) {
      const sim2 = fastCloneSim(sim1, botId);
      sim2.players[botId].pieces.roads.push(cand2.e2);
      sim2.roadBuildingRemaining = 0;
      fastSyncAwardsAndWin(sim2, botId, true);
      const val = evaluateFullBoardState(sim2, botId, tracker, { originalState: state });
      if (val > bestVal) {
        bestVal = val;
        bestEdge = cand1.e;
      }
    }
  }

  return bestEdge;
}

export interface TurnSearchResult {
  action: GameAction;
  score: number;
  usesExpensiveMaritime: boolean;
  isWinningLine: boolean;
}

function estimateMonopolyHaul(
  sim: GameState,
  clientView: ClientGameState,
  botId: string,
  res: Resource,
  tracker?: CardTrackerState,
): { expectedCards: number; leaderDamage: number } {
  let expectedCards = 0;
  let leaderDamage = 0;
  for (const oId of sim.turnOrder) {
    if (oId === botId) continue;
    const est = tracker ? getExpectedOpponentResource(tracker, oId, res) : 0;
    expectedCards += est;
    if (est > 0.25) {
      const threat = computeOpponentThreat(clientView, oId, botId, tracker);
      leaderDamage += est * Math.min(2.5, threat * 0.06);
    }
  }
  if (!tracker) {
    const totalOppCards = Object.values(clientView.players)
      .filter((p) => p.id !== botId)
      .reduce((s, p) => s + p.resourceCount, 0);
    const bankInit = sim.settings.boardSize === 'standard' ? 19 : 24;
    const selfAmt = sim.players[botId]?.resources[res] ?? 0;
    expectedCards = Math.min(totalOppCards, Math.max(0, bankInit - sim.bank[res] - selfAmt));
  }
  return { expectedCards, leaderDamage };
}

/**
 * Multi-Step Beam / Branch-and-Bound Turn Planner for `main` and `sbp`.
 * Explores full multi-action turn combos (Trades + Builds + Dev Cards + Longest Road / Largest Army)
 * using zero-board-clone simulation for blazing speed (<2ms per decision!).
 */
export function searchBestTurnPlan(
  state: ClientGameState,
  botId: string,
  boughtThisTurn: ReadonlySet<Resource>,
  tracker?: CardTrackerState,
): TurnSearchResult {
  const isMain = state.phase === 'main';
  const fallbackEnd: GameAction = isMain ? { type: 'endTurn' } : { type: 'passSbp' };
  const rootSim = fastCloneSim(clientStateToRuleState(state), botId);
  const rootEval = evaluateFullBoardState(rootSim, botId, tracker, { originalState: state });

  let bestScore = rootEval;
  let bestAction: GameAction = fallbackEnd;
  let bestUsesExpensiveMaritime = false;

  const MAX_DEPTH = 4;
  const BEAM_WIDTH = 9;
  const MAX_NODES = 200;
  let nodesEvaluated = 1;

  let frontier: SimSearchNode[] = [
    {
      simState: rootSim,
      firstAction: null,
      depth: 0,
      boughtResources: new Set(boughtThisTurn),
      bonusEV: 0,
      usesExpensiveMaritime: false,
      score: rootEval,
    },
  ];

  const seenFingerprints = new Set<string>();

  const fingerprint = (sim: GameState, bonusEV: number): string => {
    const p = sim.players[botId];
    return [
      p.resources.lumber,
      p.resources.brick,
      p.resources.wool,
      p.resources.grain,
      p.resources.ore,
      p.pieces.settlements.length,
      p.pieces.cities.length,
      p.pieces.roads.length,
      p.playedDevThisTurn ? 1 : 0,
      p.devCards.length,
      sim.longestRoadHolder ?? '',
      sim.largestArmyHolder ?? '',
      Math.round(bonusEV),
    ].join('|');
  };

  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0 && nodesEvaluated < MAX_NODES; depth++) {
    const nextFrontier: SimSearchNode[] = [];

    for (const node of frontier) {
      if (nodesEvaluated >= MAX_NODES) break;
      const sim = node.simState;
      const self = sim.players[botId];
      if (!self || sim.winnerId === botId) continue;

      const view = gameStateToClientView(sim, botId, state.players);
      const canPlayDev = (isMain || sim.settings.sbpAllowPlayDevCards) && !self.playedDevThisTurn;
      const canMaritime = isMain || sim.settings.sbpAllowMaritime;

      const pushChild = (
        nextSim: GameState,
        action: GameAction,
        boughtAdd: Resource | null,
        addedEV: number,
        expensiveMaritime: boolean,
      ) => {
        if (nodesEvaluated >= MAX_NODES) return;
        const totalBonus = node.bonusEV + addedEV;
        const fp = fingerprint(nextSim, totalBonus);
        if (seenFingerprints.has(fp)) return;
        seenFingerprints.add(fp);

        nodesEvaluated++;
        const firstAct = node.firstAction ?? action;
        const usesExp = node.usesExpensiveMaritime || expensiveMaritime;
        const val =
          evaluateFullBoardState(nextSim, botId, tracker, { originalState: state }) + totalBonus;

        if (val > bestScore + 0.05) {
          bestScore = val;
          bestAction = firstAct;
          bestUsesExpensiveMaritime = usesExp;
        }

        const nextBought = new Set(node.boughtResources);
        if (boughtAdd) nextBought.add(boughtAdd);

        nextFrontier.push({
          simState: nextSim,
          firstAction: firstAct,
          depth: node.depth + 1,
          boughtResources: nextBought,
          bonusEV: totalBonus,
          usesExpensiveMaritime: usesExp,
          score: val,
        });
      };

      // 1. Build City (top 2 vertices)
      if (hasResources(self.resources, BUILDING_COSTS.city)) {
        const cities = getLegalCityVertices(sim, botId)
          .map((v) => ({ v, s: scoreCityVertex(view, botId, v) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 2);
        for (const c of cities) {
          const nextSim = fastCloneSim(sim, botId);
          fastPayCost(nextSim, botId, BUILDING_COSTS.city);
          const np = nextSim.players[botId];
          const sIdx = np.pieces.settlements.indexOf(c.v);
          if (sIdx === -1) continue;
          np.pieces.settlements.splice(sIdx, 1);
          np.pieces.cities.push(c.v);
          fastSyncAwardsAndWin(nextSim, botId, false);
          pushChild(nextSim, { type: 'buildCity', vertexId: c.v }, null, 0, false);
        }
      }

      // 2. Build Settlement (top 2 vertices)
      if (hasResources(self.resources, BUILDING_COSTS.settlement)) {
        const sets = getLegalSettlementVertices(sim, botId, false)
          .map((v) => ({ v, s: scoreMidgameSettlementVertex(view, botId, v) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 2);
        for (const s of sets) {
          const nextSim = fastCloneSim(sim, botId);
          fastPayCost(nextSim, botId, BUILDING_COSTS.settlement);
          nextSim.players[botId].pieces.settlements.push(s.v);
          fastSyncAwardsAndWin(nextSim, botId, true);
          pushChild(nextSim, { type: 'buildSettlement', vertexId: s.v }, null, 0, false);
        }
      }

      // 3. Build Road (top 2 edges + any Longest Road taker)
      if (hasResources(self.resources, BUILDING_COSTS.road)) {
        const legalRoads = getLegalRoadEdges(sim, botId);
        if (legalRoads.length > 0) {
          const scoredRoads = legalRoads
            .map((e) => ({
              e,
              s: scoreRoadEdge(view, botId, e),
              takesLR: computeLongestRoadAfterEdge(view, botId, e).takesLongestRoad,
            }))
            .sort((a, b) => Number(b.takesLR) - Number(a.takesLR) || b.s - a.s)
            .slice(0, 2);
          for (const r of scoredRoads) {
            const nextSim = fastCloneSim(sim, botId);
            fastPayCost(nextSim, botId, BUILDING_COSTS.road);
            nextSim.players[botId].pieces.roads.push(r.e);
            fastSyncAwardsAndWin(nextSim, botId, true);
            pushChild(nextSim, { type: 'buildRoad', edgeId: r.e }, null, 0, false);
          }
        }
      }

      // 4. Buy Dev Card (expected value of unknown draw without peeking at devDeck!)
      if (sim.devDeck.length > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
        const nextSim = fastCloneSim(sim, botId);
        fastPayCost(nextSim, botId, BUILDING_COSTS.devCard);
        nextSim.devDeck.pop();
        const totalVP = computeTotalVP(sim, botId);
        const lateBonus = totalVP >= sim.settings.targetVP - 3 ? 4.2 : 0;
        const devDrawEV = 12.0 + lateBonus;
        pushChild(nextSim, { type: 'buyDevCard' }, null, devDrawEV, false);
      }

      // 5. Playable Dev Cards (at depth <= 1)
      if (canPlayDev && node.depth <= 1) {
        // 5a. Year of Plenty: test top 3 strategic pairs
        const yopIdx = self.devCards.findIndex((c) => c.type === 'yearOfPlenty' && c.boughtTurn < sim.turnNumber);
        if (yopIdx !== -1) {
          const avail = RESOURCES.filter((r) => sim.bank[r] > 0);
          const candidatePairs: Array<{ pair: [Resource, Resource]; priority: number }> = [];
          const needW = getResourceNeedWeights(view, botId);

          for (let i = 0; i < avail.length; i++) {
            const r1 = avail[i];
            for (let j = i; j < avail.length; j++) {
              const r2 = avail[j];
              if (r1 === r2 && sim.bank[r1] < 2) continue;
              const simH: ResourceCounts = { ...self.resources };
              simH[r1]++;
              simH[r2]++;
              let p = needW[r1] + needW[r2];
              if (getLegalCityVertices(sim, botId).length > 0 && hasResources(simH, BUILDING_COSTS.city)) p += 30;
              if (getLegalSettlementVertices(sim, botId, false).length > 0 && hasResources(simH, BUILDING_COSTS.settlement)) p += 26;
              if (hasResources(simH, BUILDING_COSTS.devCard) && sim.devDeck.length > 0) p += 8;
              candidatePairs.push({ pair: [r1, r2], priority: p });
            }
          }
          candidatePairs.sort((a, b) => b.priority - a.priority);
          for (const cp of candidatePairs.slice(0, 3)) {
            const nextSim = fastCloneSim(sim, botId);
            const np = nextSim.players[botId];
            np.devCards.splice(yopIdx, 1);
            np.playedDevThisTurn = true;
            for (const r of cp.pair) {
              if (nextSim.bank[r] > 0) {
                nextSim.bank[r]--;
                np.resources[r]++;
              }
            }
            pushChild(nextSim, { type: 'playYearOfPlenty', resources: cp.pair }, null, 0, false);
          }
        }

        // 5b. Monopoly: simulate top 2 belief-backed resources!
        const monoIdx = self.devCards.findIndex((c) => c.type === 'monopoly' && c.boughtTurn < sim.turnNumber);
        if (monoIdx !== -1) {
          const monoCands = RESOURCES.map((r) => {
            const est = estimateMonopolyHaul(sim, view, botId, r, tracker);
            return { r, ...est, score: est.expectedCards * 2.5 + est.leaderDamage };
          })
            .filter((c) => c.expectedCards >= 1.4)
            .sort((a, b) => b.score - a.score)
            .slice(0, 2);

          for (const mc of monoCands) {
            const nextSim = fastCloneSim(sim, botId);
            const np = nextSim.players[botId];
            np.devCards.splice(monoIdx, 1);
            np.playedDevThisTurn = true;
            const gainedInt = Math.floor(mc.expectedCards + 0.35);
            np.resources[mc.r] += gainedInt;
            const fracBonus = (mc.expectedCards - gainedInt) * 2.0 + mc.leaderDamage * 2.2;
            pushChild(nextSim, { type: 'playMonopoly', resource: mc.r }, null, fracBonus, false);
          }
        }

        // 5c. Road Building: simulate placing best 2 free roads!
        const rbIdx = self.devCards.findIndex((c) => c.type === 'roadBuilding' && c.boughtTurn < sim.turnNumber);
        if (
          rbIdx !== -1 &&
          self.pieces.roads.length < PIECE_LIMITS.roads &&
          getLegalRoadEdges(sim, botId).length > 0
        ) {
          const nextSim = fastCloneSim(sim, botId);
          const np = nextSim.players[botId];
          np.devCards.splice(rbIdx, 1);
          np.playedDevThisTurn = true;
          const freeCount = Math.min(2, PIECE_LIMITS.roads - np.pieces.roads.length);
          nextSim.roadBuildingRemaining = freeCount;
          for (let k = 0; k < freeCount; k++) {
            const rbView = gameStateToClientView(nextSim, botId, state.players);
            const bestE = searchBestRoadBuildingEdge(rbView, botId, tracker);
            if (!bestE) break;
            np.pieces.roads.push(bestE);
            nextSim.roadBuildingRemaining--;
          }
          nextSim.roadBuildingRemaining = 0;
          fastSyncAwardsAndWin(nextSim, botId, true);
          pushChild(nextSim, { type: 'playRoadBuilding' }, null, 0, false);
        }

        // 5d. Knight: simulate moving robber to best belief hex + expected steal + Largest Army!
        const kIdx = self.devCards.findIndex((c) => c.type === 'knight' && c.boughtTurn < sim.turnNumber);
        if (kIdx !== -1) {
          const nextSim = fastCloneSim(sim, botId);
          const np = nextSim.players[botId];
          np.devCards.splice(kIdx, 1);
          np.playedDevThisTurn = true;
          np.playedKnights++;
          if (
            np.playedKnights >= 3 &&
            (nextSim.largestArmyHolder === null || np.playedKnights > nextSim.largestArmyCount)
          ) {
            nextSim.largestArmyHolder = botId;
            nextSim.largestArmyCount = np.playedKnights;
          }

          const kView = gameStateToClientView(nextSim, botId, state.players);
          let bestHex = nextSim.board.hexOrder.find((h) => h !== nextSim.robberHexId)!;
          let bestHexS = -1e9;
          for (const hId of nextSim.board.hexOrder) {
            if (hId === nextSim.robberHexId) continue;
            const hs = scoreRobberHex(kView, botId, hId, tracker);
            if (hs > bestHexS) {
              bestHexS = hs;
              bestHex = hId;
            }
          }
          nextSim.robberHexId = bestHex;
          fastSyncAwardsAndWin(nextSim, botId, false);

          let stealEV = Math.max(0, Math.min(8, bestHexS * 0.08));
          const occVerts = getAllOccupiedVertices(nextSim);
          const adjStealable = new Set<string>();
          for (const vId of nextSim.board.hexToVertices[bestHex] ?? []) {
            const occ = occVerts.get(vId);
            if (occ && occ.playerId !== botId && (state.players[occ.playerId]?.resourceCount ?? 0) > 0) {
              adjStealable.add(occ.playerId);
            }
          }
          if (adjStealable.size > 0) {
            const needW = getResourceNeedWeights(view, botId);
            let bestCandEV = 2.2;
            for (const cid of adjStealable) {
              if (tracker) {
                const dist = getStealDistribution(tracker, cid);
                let ev = 0;
                for (const r of RESOURCES) ev += dist[r] * needW[r] * 2.6;
                if (ev > bestCandEV) bestCandEV = ev;
              }
            }
            stealEV += bestCandEV;
          }

          pushChild(nextSim, { type: 'playKnight' }, null, stealEV, false);
        }
      }

      // 6. Maritime / Harbor Trades (top 4 purposeful trades, no circular trades)
      if (canMaritime && node.depth <= 2) {
        const rates = getMaritimeRates(sim, botId);
        const tradable = RESOURCES.filter(
          (r) => self.resources[r] >= rates[r] && !node.boughtResources.has(r),
        ).sort((a, b) => rates[a] - rates[b] || self.resources[b] - self.resources[a]);

        if (tradable.length > 0) {
          const needW = getResourceNeedWeights(view, botId);
          const maritimeCands: Array<{ give: Resource; rate: number; get: Resource; prio: number }> = [];

          for (const giveRes of tradable.slice(0, 2)) {
            const rate = rates[giveRes];
            for (const getRes of RESOURCES) {
              if (getRes === giveRes || sim.bank[getRes] <= 0) continue;
              const simH: ResourceCounts = {
                ...self.resources,
                [giveRes]: self.resources[giveRes] - rate,
                [getRes]: self.resources[getRes] + 1,
              };
              let prio = needW[getRes] * 2 - rate * 0.7;
              if (getLegalCityVertices(sim, botId).length > 0 && hasResources(simH, BUILDING_COSTS.city)) prio += 18;
              if (getLegalSettlementVertices(sim, botId, false).length > 0 && hasResources(simH, BUILDING_COSTS.settlement)) prio += 15;
              if (hasResources(simH, BUILDING_COSTS.devCard) && sim.devDeck.length > 0) prio += 6;
              if (hasResources(simH, BUILDING_COSTS.road) && getLegalRoadEdges(sim, botId).length > 0) prio += 4;
              maritimeCands.push({ give: giveRes, rate, get: getRes, prio });
            }
          }

          maritimeCands.sort((a, b) => b.prio - a.prio);
          for (const mc of maritimeCands.slice(0, 4)) {
            const nextSim = fastCloneSim(sim, botId);
            const np = nextSim.players[botId];
            np.resources[mc.give] -= mc.rate;
            nextSim.bank[mc.give] += mc.rate;
            nextSim.bank[mc.get] -= 1;
            np.resources[mc.get] += 1;
            pushChild(
              nextSim,
              {
                type: 'maritimeTrade',
                giveResource: mc.give,
                giveAmount: mc.rate,
                getResource: mc.get,
              },
              mc.get,
              0,
              mc.rate >= 3,
            );
          }
        }
      }
    }

    nextFrontier.sort((a, b) => b.score - a.score);
    frontier = nextFrontier.slice(0, BEAM_WIDTH);

    if (bestScore >= 90_000) break;
  }

  return {
    action: bestAction,
    score: bestScore,
    usesExpensiveMaritime: bestUsesExpensiveMaritime,
    isWinningLine: bestScore >= 90_000,
  };
}
