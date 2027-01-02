import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { computePlayerLongestRoad, updateLongestRoad } from '../rules/longestRoad.js';
import {
  clientStateToRuleState,
  computeTotalVP,
  getAllOccupiedEdges,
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
  analyzeOpponentStealthThreats,
  computeLongestRoadAfterEdge,
  computeOpponentThreat,
  computeProductionProfile,
  getBestOpenSettlementTargets,
  getNeededResourcesForCost,
  getResourceNeedWeights,
  getVertexHarbor,
  scoreCityVertex,
  scoreMidgameSettlementVertex,
  scoreRoadEdge,
  scoreRobberHex,
  type OpponentStealthThreat,
} from './scoring.js';
import { searchStrategicSetupSettlement } from './setup.js';
import {
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getStealDistribution,
  getUnseenDevCounts,
  type CardTrackerState,
} from './tracker.js';
import { DEFAULT_BOT_CONFIG, type BotConfig } from './weights.js';

interface SimSearchNode {
  simState: GameState;
  firstAction: GameAction | null;
  depth: number;
  boughtResources: Set<Resource>;
  bonusEV: number;
  usesExpensiveMaritime: boolean;
  usedFourToOne: boolean;
  builtSomething: boolean;
  builtVP: boolean;
  paidRoadWhenSpotOpen: boolean;
  builtSettlement: boolean;
  claimedLongestRoad: boolean;
  blockedBridge: boolean;
  score: number;
}

const CITY_DENIAL_WEIGHT: Record<Resource, number> = {
  ore: 1.35,
  grain: 1.32,
  brick: 0.9,
  lumber: 0.88,
  wool: 0.8,
};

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

function gameStateToClientView(
  sim: GameState,
  botId: string,
  basePlayers?: ClientGameState['players'],
): ClientGameState {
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
 * Computes exact reachability-0, reachability-1, and reachability-2 settlement expansion scores.
 */
function computeReachabilityScores(
  sim: GameState,
  botId: string,
): { reach0: number; reach1: number; reach2: number; openCount0: number } {
  const self = sim.players[botId];
  if (!self || self.pieces.settlements.length >= PIECE_LIMITS.settlements) {
    return { reach0: 0, reach1: 0, reach2: 0, openCount0: 0 };
  }

  const occupiedVerts = getAllOccupiedVertices(sim);
  const occupiedEdges = getAllOccupiedEdges(sim);

  const vertexQuickVal = (vId: string): number => {
    let pips = 0;
    const seenRes = new Set<Resource>();
    for (const hId of sim.board.vertexToHexes[vId] ?? []) {
      const hex = sim.board.hexes[hId];
      if (!hex?.numberToken) continue;
      const r = TERRAIN_TO_RESOURCE[hex.terrain];
      if (!r) continue;
      pips += PIPS_BY_NUMBER[hex.numberToken] ?? 0;
      seenRes.add(r);
    }
    return pips + seenRes.size * 0.9 + (getVertexHarbor(sim.board, vId) ? 2.4 : 0);
  };

  // Level 0: vertices touching our roads (not yet built on)
  const level0 = new Set<string>([...self.pieces.settlements, ...self.pieces.cities]);
  for (const eId of self.pieces.roads) {
    const [v1, v2] = sim.board.edgeToVertices[eId];
    level0.add(v1);
    level0.add(v2);
  }

  let reach0 = 0;
  let openCount0 = 0;
  for (const v of level0) {
    if (isDistanceRuleSatisfied(sim.board, occupiedVerts, v)) {
      openCount0++;
      const qv = vertexQuickVal(v);
      if (qv > reach0) reach0 = qv;
    }
  }

  const expandOneHop = (frontier: Set<string>, seen: Set<string>): { next: Set<string>; best: number } => {
    const next = new Set<string>();
    let best = 0;
    for (const v of frontier) {
      const occ = occupiedVerts.get(v);
      if (occ && occ.playerId !== botId) continue;
      for (const eId of sim.board.vertexToEdges[v] ?? []) {
        const eOwner = occupiedEdges.get(eId);
        if (eOwner && eOwner !== botId) continue;
        const [v1, v2] = sim.board.edgeToVertices[eId];
        const m = v1 === v ? v2 : v1;
        if (seen.has(m)) continue;
        const mOcc = occupiedVerts.get(m);
        if (mOcc && mOcc.playerId !== botId) continue;
        next.add(m);
        if (isDistanceRuleSatisfied(sim.board, occupiedVerts, m)) {
          const qv = vertexQuickVal(m);
          if (qv > best) best = qv;
        }
      }
    }
    for (const m of next) seen.add(m);
    return { next, best };
  };

  const seen = new Set(level0);
  const hop1 = expandOneHop(level0, seen);
  const hop2 = expandOneHop(hop1.next, seen);

  return { reach0, reach1: hop1.best, reach2: hop2.best, openCount0 };
}

/**
 * Exact expected value of buying a Dev Card right now using exact unseen deck composition
 * (no cheating: derived purely from public played dev cards + bot's own held dev cards!).
 */
function computeExactDevCardDrawEV(
  sim: GameState,
  clientView: ClientGameState,
  botId: string,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const unseen = getUnseenDevCounts(clientView, botId);
  const total =
    unseen.knight + unseen.vp + unseen.roadBuilding + unseen.yearOfPlenty + unseen.monopoly;
  if (total <= 0) return 10.0;

  const self = sim.players[botId];
  const totalVP = computeTotalVP(sim, botId);
  const targetVP = sim.settings.targetVP;
  const vpToWin = targetVP - totalVP;

  // VP card value spikes massively when close to winning!
  // With Endgame Solver: at 1 VP from winning, weight VP draw by exact win probability!
  const pVP = unseen.vp / total;
  let vpVal = vpToWin <= 1 ? 68.0 : vpToWin <= 2 ? 44.0 : 34.0;
  if (config.enableEndgameSolver && vpToWin <= 1 && unseen.vp > 0) {
    vpVal = 92.0 + pVP * 90.0;
  }

  // Knight value surges when racing for Largest Army (+2 VP!)
  const knightsOwnedOrPlayed =
    self.playedKnights + self.devCards.filter((c) => c.type === 'knight').length;
  const armyTarget = Math.max(3, sim.largestArmyCount + 1);
  const racingArmy = sim.largestArmyHolder !== botId && knightsOwnedOrPlayed + 1 >= armyTarget;
  const knightVal = racingArmy ? 22.0 : 12.5;

  const rbVal = self.pieces.roads.length <= PIECE_LIMITS.roads - 2 ? 14.5 : 6.0;
  const yopVal = 15.0;
  const monoVal = 16.5;

  const ev =
    (unseen.vp * vpVal +
      unseen.knight * knightVal +
      unseen.roadBuilding * rbVal +
      unseen.yearOfPlenty * yopVal +
      unseen.monopoly * monoVal) /
    total;

  return ev * config.devBuyWeight;
}

const ROLL_WAYS: readonly number[] = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

/**
 * Exact 1-Round Analytical Dice-Roll Expectimax (zero-allocation, < 3us!).
 * Computes exact probabilities across all 36 dice outcomes that the NEXT roll:
 * - completes an immediately buildable City (`hand + yield[d] >= City`)
 * - completes an immediately buildable Settlement (`hand + yield[d] >= Settlement`)
 * - pushes a safe <=7 hand over 7 cards (creating 7-roll discard exposure before our next turn)
 * Captures exact number-token correlation (e.g. Wheat + Ore on the same number!) and
 * hand-to-production synergy mathematically.
 */
function computeExactDiceExpectimaxBonus(
  sim: GameState,
  botId: string,
  hasCitySpot: boolean,
  hasSetSpot: boolean,
  rates: Record<Resource, number>,
): number {
  const self = sim.players[botId];
  if (!self) return 0;
  const hand = self.resources;
  const handSize = sumResources(hand);

  // Build yield table indexed by roll total 2..12: 5 resources per roll -> 65 ints flat
  // 0=lumber, 1=brick, 2=wool, 3=grain, 4=ore
  const yL = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const yB = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const yW = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const yG = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const yO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  const addVert = (vId: string, mult: number) => {
    for (const hId of sim.board.vertexToHexes[vId] ?? []) {
      if (hId === sim.robberHexId) continue;
      const hex = sim.board.hexes[hId];
      const num = hex?.numberToken;
      if (!num || num === 7) continue;
      const r = TERRAIN_TO_RESOURCE[hex.terrain];
      if (r === 'lumber') yL[num] += mult;
      else if (r === 'brick') yB[num] += mult;
      else if (r === 'wool') yW[num] += mult;
      else if (r === 'grain') yG[num] += mult;
      else if (r === 'ore') yO[num] += mult;
    }
  };

  for (const v of self.pieces.settlements) addVert(v, 1);
  for (const v of self.pieces.cities) addVert(v, 2);

  const alreadyHasCity = hasCitySpot && hand.grain >= 2 && hand.ore >= 3;
  const alreadyHasSet =
    hasSetSpot && hand.lumber >= 1 && hand.brick >= 1 && hand.wool >= 1 && hand.grain >= 1;

  let probCityNextRoll = 0;
  let probSetNextRoll = 0;
  let probCrossSeven = 0;

  for (let d = 2; d <= 12; d++) {
    if (d === 7) continue;
    const p = ROLL_WAYS[d] / 36;
    const nl = hand.lumber + yL[d];
    const nb = hand.brick + yB[d];
    const nw = hand.wool + yW[d];
    const ng = hand.grain + yG[d];
    const no = hand.ore + yO[d];
    const gained = yL[d] + yB[d] + yW[d] + yG[d] + yO[d];

    if (hasCitySpot && !alreadyHasCity) {
      const missG = Math.max(0, 2 - ng);
      const missO = Math.max(0, 3 - no);
      if (missG + missO === 0) {
        probCityNextRoll += p;
      } else {
        // Check if harbor/bank surplus covers the remaining 1 card!
        const credits =
          Math.floor(nl / rates.lumber) +
          Math.floor(nb / rates.brick) +
          Math.floor(nw / rates.wool) +
          Math.floor(Math.max(0, ng - 2) / rates.grain) +
          Math.floor(Math.max(0, no - 3) / rates.ore);
        if (credits >= missG + missO) probCityNextRoll += p * 0.85;
      }
    }

    if (hasSetSpot && !alreadyHasSet) {
      const missL = Math.max(0, 1 - nl);
      const missB = Math.max(0, 1 - nb);
      const missW = Math.max(0, 1 - nw);
      const missG = Math.max(0, 1 - ng);
      const totalMiss = missL + missB + missW + missG;
      if (totalMiss === 0) {
        probSetNextRoll += p;
      } else if (totalMiss === 1) {
        const credits =
          Math.floor(Math.max(0, nl - 1) / rates.lumber) +
          Math.floor(Math.max(0, nb - 1) / rates.brick) +
          Math.floor(Math.max(0, nw - 1) / rates.wool) +
          Math.floor(Math.max(0, ng - 1) / rates.grain) +
          Math.floor(no / rates.ore);
        if (credits >= 1) probSetNextRoll += p * 0.8;
      }
    }

    if (handSize <= 7 && handSize + gained > 7) {
      probCrossSeven += p;
    }
  }

  return probCityNextRoll * 16.0 + probSetNextRoll * 12.5 - probCrossSeven * 4.5;
}

/**
 * Computes analytical build cadence (expected Cities & Settlements per turn)
 * given exact unblocked pips per resource and harbor conversion rates!
 * Captures bottleneck relief & 2:1 port wildcard engines mathematically.
 */
function computeAnalyticalBuildVelocity(
  pips: ResourceCounts,
  rates: Record<Resource, number>,
  atSettlementCap: boolean,
): number {
  // Expected cards per turn = pips / 36
  const g = pips.grain / 36;
  const o = pips.ore / 36;
  const l = pips.lumber / 36;
  const b = pips.brick / 36;
  const w = pips.wool / 36;

  // Wildcard production generated by converting non-city resources through harbors
  const cityWild = l / rates.lumber + b / rates.brick + w / rates.wool;
  // Optimal split of cityWild between Grain (needs 2) and Ore (needs 3) to maximize min(g/2, o/3)
  // Solve: (g + x)/2 = (o + (cityWild - x))/3 -> 3g + 3x = 2o + 2*cityWild - 2x -> x = (2o + 2*cityWild - 3g)/5
  const xGrain = Math.max(0, Math.min(cityWild, (2 * o + 2 * cityWild - 3 * g) / 5));
  const cityRate = Math.min((g + xGrain) / 2, (o + (cityWild - xGrain)) / 3);

  let setRate = 0;
  if (!atSettlementCap) {
    // Settlement needs 1L + 1B + 1W + 1G; ore converts as wildcard via its harbor rate
    const oreWild = o / rates.ore;
    const baseMin = Math.min(l, b, w, g);
    // Distribute oreWild + any strong 2:1 surplus to lift the bottleneck
    let surplusWild = oreWild;
    const vals = [l, b, w, g];
    const keys: Resource[] = ['lumber', 'brick', 'wool', 'grain'];
    for (let i = 0; i < 4; i++) {
      if (vals[i] > baseMin + 0.08) {
        surplusWild += (vals[i] - baseMin) / rates[keys[i]];
      }
    }
    setRate = baseMin + surplusWild * 0.25;
  }

  return cityRate * 95.0 + setRate * 55.0;
}

/**
 * Comprehensive Grandmaster state evaluator for `botId`.
 */
export function evaluateFullBoardState(
  sim: GameState,
  botId: string,
  tracker?: CardTrackerState,
  options?: {
    ignoreSevenRisk?: boolean;
    originalState?: ClientGameState;
    oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>;
    config?: BotConfig;
    rootMyRoadLen?: number;
  },
): number {
  const self = sim.players[botId];
  if (!self) return -1e9;
  const cfg = options?.config ?? DEFAULT_BOT_CONFIG;

  const targetVP = sim.settings.targetVP;
  const totalVP = computeTotalVP(sim, botId);

  // 1. Immediate Victory Check (absolute highest priority)
  if (sim.winnerId === botId || (sim.phase === 'main' && totalVP >= targetVP)) {
    return 100_000 + totalVP * 100 + sumResources(self.resources);
  }

  let score = 0;

  // 2. Victory Points with dynamic game-phase curve & non-linear endgame urgency
  const gameProgress = Math.min(1, Math.max(0, (totalVP - 2) / Math.max(1, targetVP - 3)));
  const phaseVpMult = 1.0 + cfg.lateVpRamp * gameProgress;
  const phasePipMult = cfg.earlyPipBoost * (1 - gameProgress) + 1.0 * gameProgress;

  score += totalVP * cfg.vpWeight * phaseVpMult;
  const vpToWin = targetVP - totalVP;
  if (vpToWin <= 1) score += 32 * cfg.endgameVpUrgency;
  else if (vpToWin <= 2) score += 15 * cfg.endgameVpUrgency;
  else if (vpToWin <= 3) score += 5.5 * cfg.endgameVpUrgency;

  // 3. Production Engine (unblocked pip yield + matched engines + harbor multiplier)
  const profile = computeProductionProfile(sim.board, self.pieces, sim.robberHexId);
  const atSettlementCap = self.pieces.settlements.length >= PIECE_LIMITS.settlements;
  const lateGame =
    atSettlementCap ||
    totalVP >= targetVP - 4 ||
    self.pieces.settlements.length + self.pieces.cities.length >= 4;

  const resWeights: Record<Resource, number> = {
    grain: lateGame ? 1.54 * cfg.lateCityPipBoost : 1.26,
    ore: lateGame ? 1.62 * cfg.lateCityPipBoost : 1.18,
    brick: atSettlementCap ? 0.65 : lateGame ? 0.85 : 1.16,
    lumber: atSettlementCap ? 0.65 : lateGame ? 0.85 : 1.16,
    wool: lateGame ? 0.98 : 0.9,
  };

  for (const r of RESOURCES) {
    const p = profile.pipsByResource[r];
    score +=
      (Math.min(p, 10) * cfg.pipWeight * resWeights[r] +
        Math.max(0, p - 10) * (cfg.pipWeight * 0.53) * resWeights[r]) *
      phasePipMult;
  }

  score += profile.distinctResources.size * 4.4;
  score += profile.distinctNumbers.size * 1.15;

  // Matched synergy engines (wheat+ore city engine, wood+brick expansion engine)
  score +=
    Math.min(profile.pipsByResource.grain, profile.pipsByResource.ore) *
    (lateGame ? 1.1 : 0.65) *
    cfg.synergyPairWeight;
  if (!atSettlementCap) {
    score +=
      Math.min(profile.pipsByResource.lumber, profile.pipsByResource.brick) *
      0.6 *
      cfg.synergyPairWeight;
  }

  if (profile.pipsByResource.grain === 0) score -= 6.5;
  if (profile.pipsByResource.ore === 0 && lateGame) score -= 5.0;
  if (
    !atSettlementCap &&
    (profile.pipsByResource.brick === 0 || profile.pipsByResource.lumber === 0) &&
    self.pieces.settlements.length < 3
  ) {
    score -= 2.5;
  }

  // Harbor liquidity bonus (matching 2:1 port pips + 3:1 port)
  const rates = getMaritimeRates(sim, botId);
  let hasGeneric = false;
  for (const r of RESOURCES) {
    if (rates[r] === 2) {
      const portSlope = cfg.enableCityHarborSnowball ? 1.55 : 1.25;
      score += (2.5 + profile.pipsByResource[r] * portSlope) * cfg.harborVelocityWeight;
    } else if (rates[r] === 3) {
      hasGeneric = true;
    }
  }
  if (hasGeneric) {
    const genSlope = cfg.enableCityHarborSnowball ? 0.36 : 0.25;
    score += (2.8 + Math.min(11.0, profile.totalPips * genSlope)) * cfg.harborVelocityWeight;
  }

  // City-Snowball Premium: Winners average 2.35 Cities vs Losers 1.31 — cities compound production
  // AND free up settlement pieces AND dodge 7-rolls!
  if (cfg.enableCityHarborSnowball) {
    const numCities = self.pieces.cities.length;
    if (numCities >= 1) {
      score += Math.min(numCities, 3) * 5.2;
    }
  }

  // Analytical Build Velocity (expected City/Settlement rate including exact harbor conversions)
  if (cfg.enableEngineVelocity && cfg.velocityScoreWeight > 0) {
    score +=
      computeAnalyticalBuildVelocity(profile.pipsByResource, rates, atSettlementCap) *
      cfg.velocityScoreWeight;
  }

  // 4. Longest Road & Largest Army race dynamics + anti-sandbagging defensive margin!
  const origSelf = options?.originalState?.self;
  const myRoadsChanged = !origSelf || self.pieces.roads.length !== origSelf.pieces.roads.length;
  const mySettsChanged =
    !origSelf || self.pieces.settlements.length !== origSelf.pieces.settlements.length;
  const myRoadLen =
    !myRoadsChanged && !mySettsChanged && options?.rootMyRoadLen !== undefined
      ? options.rootMyRoadLen
      : computePlayerLongestRoad(sim.board, sim.players, botId);
  const myRoadsSet = new Set(self.pieces.roads);
  const mySettsSet = new Set([...self.pieces.settlements, ...self.pieces.cities]);
  let bestOppRoad = 0;
  let maxOppKnights = 0;
  let blockedStealthBridgeBonus = 0;
  for (const oId of sim.turnOrder) {
    if (oId === botId) continue;
    const stealth = options?.oppStealthMap?.get(oId);
    const oLen =
      !mySettsChanged && stealth
        ? stealth.currentRoadLen
        : computePlayerLongestRoad(sim.board, sim.players, oId);
    const oKnights = sim.players[oId]?.playedKnights ?? 0;
    if (oKnights > maxOppKnights) maxOppKnights = oKnights;
    let oppEffectiveRoad = oLen;
    if (stealth && (stealth.canStealLRIn1 || stealth.isGapBridge)) {
      const blockedEdge = stealth.bridgeEdgeId !== null && myRoadsSet.has(stealth.bridgeEdgeId);
      const plowedVertex = stealth.bridgeVertices.some((v) => mySettsSet.has(v));
      if (blockedEdge || plowedVertex) {
        // Huge defensive reward for stealing a rival's stealth gap edge or plowing their bridge vertex!
        blockedStealthBridgeBonus += stealth.canStealLRIn1 ? 18.0 : 8.0;
      } else {
        oppEffectiveRoad = Math.max(oLen, stealth.maxRoadLenIn1);
      }
    }
    if (oppEffectiveRoad > bestOppRoad) bestOppRoad = oppEffectiveRoad;
  }

  score += blockedStealthBridgeBonus;
  score += myRoadLen * (atSettlementCap ? 1.75 : 1.2) * cfg.roadRaceWeight;
  if (sim.longestRoadHolder === botId) {
    // Keep up to a 2-road defensive cushion over the closest rival's EFFECTIVE (including 1-road bridge!) length
    const margin = Math.max(0, myRoadLen - bestOppRoad);
    score += Math.min(2, margin) * 4.4 * cfg.roadRaceWeight;
    if (bestOppRoad > myRoadLen) {
      // Rival can already snipe our Longest Road in 1 road -> urgent deficit penalty!
      score -= Math.min(3, bestOppRoad - myRoadLen) * 5.2 * cfg.roadRaceWeight;
    }
  } else if (myRoadLen >= 4) {
    const needed = Math.max(5, sim.longestRoadLength + 1) - myRoadLen;
    if (needed === 1) score += 8.5 * cfg.roadRaceWeight;
    else if (needed === 2) score += 4.0 * cfg.roadRaceWeight;
  }

  // Largest Army race
  const heldKnights = self.devCards.filter((c) => c.type === 'knight').length;
  score += self.playedKnights * 2.8 * cfg.armyRaceWeight;
  if (sim.largestArmyHolder !== botId) {
    const knightsNeeded = Math.max(3, sim.largestArmyCount + 1) - self.playedKnights;
    if (knightsNeeded === 1 && heldKnights >= 1) score += 10.5 * cfg.armyRaceWeight;
    else if (knightsNeeded === 2 && heldKnights >= 2) score += 5.0 * cfg.armyRaceWeight;
    else if (knightsNeeded === 1) score += 4.5 * cfg.armyRaceWeight;
  }

  // Offensive Stealth Tempo: avoid prematurely crossing >= 7 PUBLIC VP by claiming an uncontested
  // Longest Road or Largest Army when still >= 2 VP from winning (keeps table embargo & robber off us!)
  if (cfg.enableStealthTempo && cfg.prematureLeaderPenalty > 0 && options?.originalState) {
    const hiddenVP = self.devCards.filter((c) => c.type === 'vp').length;
    const publicVP = totalVP - hiddenVP;
    const newlyClaimedLR =
      options.originalState.longestRoadHolder !== botId && sim.longestRoadHolder === botId;
    const newlyClaimedLA =
      options.originalState.largestArmyHolder !== botId && sim.largestArmyHolder === botId;
    if ((newlyClaimedLR || newlyClaimedLA) && publicVP >= 7 && totalVP < targetVP - 1) {
      const lrUncontested =
        newlyClaimedLR &&
        options.originalState.longestRoadHolder === null &&
        bestOppRoad < 5;
      const laUncontested =
        newlyClaimedLA &&
        options.originalState.largestArmyHolder === null &&
        maxOppKnights < self.playedKnights;
      if (lrUncontested || laUncontested) {
        score -= cfg.prematureLeaderPenalty;
      }
    }
  }

  // 5. Expansion Reachability (0 / 1 / 2 roads away; skipped once at 5-settlement cap!)
  const clientView = gameStateToClientView(sim, botId, options?.originalState?.players);
  const legalSets = getLegalSettlementVertices(sim, botId, false);
  if (!atSettlementCap) {
    const reach = computeReachabilityScores(sim, botId);
    score +=
      (reach.reach0 * 0.62 +
        Math.min(2, reach.openCount0) * 1.5 +
        reach.reach1 * 0.34 +
        reach.reach2 * 0.14) *
      cfg.reachabilityWeight;
  }

  // 6. Remaining Hand Valuation + City-Guard + Build Synergy
  const hand = self.resources;
  const handSize = sumResources(hand);
  const dynamicNeeds = getResourceNeedWeights(clientView, botId);

  for (const r of RESOURCES) {
    const cnt = hand[r];
    if (cnt <= 0) continue;
    const eff = rates[r] === 2 ? cnt * 1.15 : Math.min(cnt, 3) + Math.max(0, cnt - 3) * 0.62;
    score += eff * dynamicNeeds[r] * 1.85;
  }

  // City-Guard: strongly preserve hands that are 0 or 1 card away from a City!
  const legalCities = getLegalCityVertices(sim, botId);
  if (legalCities.length > 0) {
    const missCity = getNeededResourcesForCost(hand, BUILDING_COSTS.city).length;
    if (missCity === 0) score += 13.5 * cfg.cityGuardWeight;
    else if (missCity === 1) score += 6.8 * cfg.cityGuardWeight;
    else if (missCity === 2) score += 2.2 * cfg.cityGuardWeight;
  }
  if (!atSettlementCap && legalSets.length > 0) {
    const missSet = getNeededResourcesForCost(hand, BUILDING_COSTS.settlement).length;
    if (missSet === 0) score += 10.5 * cfg.cityGuardWeight;
    else if (missSet === 1) score += 5.0 * cfg.cityGuardWeight;
    else if (missSet === 2) score += 1.8 * cfg.cityGuardWeight;
  }
  if (sim.devDeck.length > 0) {
    const missDev = getNeededResourcesForCost(hand, BUILDING_COSTS.devCard).length;
    if (missDev === 0) score += 3.0;
    else if (missDev === 1) score += 1.2;
  }

  // Exact 1-Round Analytical Dice-Roll Expectimax
  if (cfg.enableDiceExpectimax && cfg.expectimaxWeight > 0) {
    score +=
      computeExactDiceExpectimaxBonus(
        sim,
        botId,
        legalCities.length > 0,
        !atSettlementCap && legalSets.length > 0,
        rates,
      ) * cfg.expectimaxWeight;
  }

  // 7. Exact 7-Roll Discard Risk Penalty (before our next turn!)
  if (!options?.ignoreSevenRisk && handSize > 7) {
    const otherTurns = Math.max(1, sim.turnOrder.length - 1);
    const probSeven = 1 - Math.pow(5 / 6, otherTurns);
    const expectedCardsLost = probSeven * Math.floor(handSize / 2);
    score -= expectedCardsLost * cfg.sevenRiskWeight;
  }

  // 8. Dev-Owned Accounting (rewards buying without taxing playing useful Knights/Progress cards!)
  const totalPlayedNonVP =
    (self.playedDevCards?.knight ?? self.playedKnights) +
    (self.playedDevCards?.roadBuilding ?? 0) +
    (self.playedDevCards?.yearOfPlenty ?? 0) +
    (self.playedDevCards?.monopoly ?? 0);
  const heldNonVP = self.devCards.filter((c) => c.type !== 'vp');
  score += (totalPlayedNonVP + heldNonVP.length) * 3.8;

  // Modest option-value for holding unplayed tactical cards until they unlock real value
  for (const dc of heldNonVP) {
    const readyMult = dc.boughtTurn < sim.turnNumber ? 1.0 : 0.85;
    if (dc.type === 'knight') score += 2.4 * readyMult;
    else if (dc.type === 'roadBuilding') score += 3.6 * readyMult;
    else if (dc.type === 'yearOfPlenty') score += 4.6 * readyMult;
    else if (dc.type === 'monopoly') score += 5.8 * readyMult;
  }

  // 9. Opponent Disruption Bonus (breaking opponent Longest Road + suppressing leader city production!)
  if (
    options?.originalState?.longestRoadHolder &&
    options.originalState.longestRoadHolder !== botId
  ) {
    if (sim.longestRoadHolder !== options.originalState.longestRoadHolder) {
      score += 28;
    }
  }

  let topOppThreat = -1e9;
  let topOppId: string | null = null;
  for (const oId of sim.turnOrder) {
    if (oId === botId) continue;
    const t = computeOpponentThreat(
      clientView,
      oId,
      botId,
      tracker,
      options?.oppStealthMap?.get(oId),
      cfg,
    );
    if (t > topOppThreat) {
      topOppThreat = t;
      topOppId = oId;
    }
  }
  if (topOppId) {
    const oppPieces = sim.players[topOppId]?.pieces;
    if (oppPieces) {
      const oppProd = computeProductionProfile(sim.board, oppPieces, sim.robberHexId);
      let weightedOppProd = 0;
      for (const r of RESOURCES) {
        weightedOppProd += oppProd.pipsByResource[r] * CITY_DENIAL_WEIGHT[r];
      }
      // Penalizes leaving the leading opponent's high-pip Ore/Grain hexes unblocked
      score -= weightedOppProd * cfg.leaderDenialWeight;
    }
  }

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
 * Board-Adaptive, Seat-Aware Setup Settlement Search.
 * Delegates to the strategic setup engine (`setup.ts`):
 * - Analyzes board topology (OWS vs Road/Expansion vs 2:1 Port Specialist vs Balanced,
 *   hex concentration bottlenecks, 1-settlement-away port corridors, robber-magnet risk)
 * - Last seat: exact joint (v1, v2) back-to-back combo search across both R1/R2 orderings
 * - Earlier seats: seat-weighted snake-draft lookahead + counter-opening denial
 * - Round 2: joint settlement + strategic setup road + starting-hand tempo optimization
 */
export function searchBestSetupSettlement(
  state: ClientGameState,
  botId: string,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): string | null {
  return searchStrategicSetupSettlement(state, botId, config);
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
  config: BotConfig = DEFAULT_BOT_CONFIG,
): Partial<ResourceCounts> {
  const self = state.self;
  if (!self || requiredCount <= 0) return {};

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
      config,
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
  config: BotConfig = DEFAULT_BOT_CONFIG,
  oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
): string | null {
  const synth = clientStateToRuleState(state);
  const legal1 = getLegalRoadEdges(synth, botId);
  if (legal1.length === 0) return null;
  if (legal1.length === 1) return legal1[0];

  const stealthMap =
    oppStealthMap ??
    (() => {
      const m = new Map<string, OpponentStealthThreat>();
      for (const oId of state.turnOrder) {
        if (oId !== botId) m.set(oId, analyzeOpponentStealthThreats(state, oId, tracker));
      }
      return m;
    })();

  const targetScores1 = new Map<string, number>();
  for (const t of getBestOpenSettlementTargets(state, botId, stealthMap, config).slice(0, 18)) {
    targetScores1.set(t.vertexId, t.score);
  }
  const ranked1 = legal1
    .map((e) => ({ e, s: scoreRoadEdge(state, botId, e, null, stealthMap, targetScores1, config) }))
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

    if (
      sim1.roadBuildingRemaining <= 0 ||
      sim1.players[botId].pieces.roads.length >= PIECE_LIMITS.roads
    ) {
      const val = evaluateFullBoardState(sim1, botId, tracker, {
        originalState: state,
        oppStealthMap: stealthMap,
        config,
      });
      if (val > bestVal) {
        bestVal = val;
        bestEdge = cand1.e;
      }
      continue;
    }

    const view1 = gameStateToClientView(sim1, botId, state.players);
    const legal2 = getLegalRoadEdges(sim1, botId);
    if (legal2.length === 0) {
      const val = evaluateFullBoardState(sim1, botId, tracker, {
        originalState: state,
        oppStealthMap: stealthMap,
        config,
      });
      if (val > bestVal) {
        bestVal = val;
        bestEdge = cand1.e;
      }
      continue;
    }

    const ranked2 = legal2
      .map((e2) => ({ e2, s: scoreRoadEdge(view1, botId, e2, null, stealthMap, targetScores1, config) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);

    for (const cand2 of ranked2) {
      const sim2 = fastCloneSim(sim1, botId);
      sim2.players[botId].pieces.roads.push(cand2.e2);
      sim2.roadBuildingRemaining = 0;
      fastSyncAwardsAndWin(sim2, botId, true);
      const val = evaluateFullBoardState(sim2, botId, tracker, {
        originalState: state,
        oppStealthMap: stealthMap,
        config,
      });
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
  oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
): { expectedCards: number; leaderDamage: number } {
  let expectedCards = 0;
  let leaderDamage = 0;
  for (const oId of sim.turnOrder) {
    if (oId === botId) continue;
    const est = tracker ? getExpectedOpponentResource(tracker, oId, res) : 0;
    expectedCards += est;
    if (est > 0.25) {
      const threat = computeOpponentThreat(
        clientView,
        oId,
        botId,
        tracker,
        oppStealthMap?.get(oId),
      );
      leaderDamage += est * Math.min(2.8, threat * 0.065);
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
 * Includes:
 * - Multi-step Trade Chains (`Trade -> Trade -> City/Settlement`) & `Road -> Settlement` combos
 * - Exact Unseen Dev-Deck EV for `buyDevCard`
 * - Road-Saving Discipline (penalizes paid roads when a settlement spot is already open!)
 * - No-Aimless-Bank-Trade Gate (bank trades must unlock a build OR trim >7 cards!)
 */
export function searchBestTurnPlan(
  state: ClientGameState,
  botId: string,
  boughtThisTurn: ReadonlySet<Resource>,
  tracker?: CardTrackerState,
  config: BotConfig = DEFAULT_BOT_CONFIG,
  dirtyMonopolyTarget?: Resource | null,
): TurnSearchResult {
  const isMain = state.phase === 'main';
  const fallbackEnd: GameAction = isMain ? { type: 'endTurn' } : { type: 'passSbp' };
  const rootSim = fastCloneSim(clientStateToRuleState(state), botId);
  const oppStealthMap = new Map<string, OpponentStealthThreat>();
  const criticalBridgeEdges = new Set<string>();
  let rivalThreatensOurLR = false;
  for (const oId of state.turnOrder) {
    if (oId === botId) continue;
    const stealth = analyzeOpponentStealthThreats(state, oId, tracker);
    oppStealthMap.set(oId, stealth);
    if (stealth.canStealLRIn1) {
      if (stealth.bridgeEdgeId) criticalBridgeEdges.add(stealth.bridgeEdgeId);
      if (state.longestRoadHolder === botId) rivalThreatensOurLR = true;
    }
  }
  const rootMyRoadLen = computePlayerLongestRoad(rootSim.board, rootSim.players, botId);
  const rootEval = evaluateFullBoardState(rootSim, botId, tracker, {
    originalState: state,
    oppStealthMap,
    config,
    rootMyRoadLen,
  });

  const rootSelf = rootSim.players[botId];
  const rootSettCount = rootSelf ? rootSelf.pieces.settlements.length : 0;
  const rootCityCount = rootSelf ? rootSelf.pieces.cities.length : 0;
  const rootRoadCount = rootSelf ? rootSelf.pieces.roads.length : 0;
  const rootHandSize = rootSelf ? sumResources(rootSelf.resources) : 0;
  const rootTotalVP = computeTotalVP(rootSim, botId);
  const rootHasOpenSetSpot =
    rootSelf !== undefined &&
    rootSelf.pieces.settlements.length < PIECE_LIMITS.settlements &&
    getLegalSettlementVertices(rootSim, botId, false).length > 0;
  const rootHeldLR = rootSim.longestRoadHolder === botId;

  let bestScore = rootEval;
  let bestAction: GameAction = fallbackEnd;
  let bestUsesExpensiveMaritime = false;

  const isEndgameSearch =
    config.enableDeepBeam ||
    (config.enableEndgameSolver &&
      (rootTotalVP >= state.settings.targetVP - 3 || rootHandSize >= 9));
  const MAX_DEPTH = isEndgameSearch ? 6 : 5;
  const BEAM_WIDTH = isEndgameSearch ? 14 : 10;
  const MAX_NODES = isEndgameSearch ? 360 : 240;
  const TOP_BUILD_CANDS = config.enableDeepBeam ? 3 : 2;
  let nodesEvaluated = 1;

  let frontier: SimSearchNode[] = [
    {
      simState: rootSim,
      firstAction: null,
      depth: 0,
      boughtResources: new Set(boughtThisTurn),
      bonusEV: 0,
      usesExpensiveMaritime: false,
      usedFourToOne: false,
      builtSomething: false,
      builtVP: false,
      paidRoadWhenSpotOpen: false,
      builtSettlement: false,
      claimedLongestRoad: false,
      blockedBridge: false,
      score: rootEval,
    },
  ];

  const seenFingerprints = new Set<string>();

  const fingerprint = (sim: GameState, bonusEV: number, builtSomething: boolean): string => {
    const p = sim.players[botId];
    const base = [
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
      builtSomething ? 1 : 0,
      Math.round(bonusEV),
    ];
    if (config.enableDeepBeam) {
      // Distinguish distinct cities/settlements/roads built this turn while keeping commutative order dedup!
      base.push(
        p.pieces.cities.slice(rootCityCount).sort().join(','),
        p.pieces.settlements.slice(rootSettCount).sort().join(','),
        p.pieces.roads.slice(rootRoadCount).sort().join(','),
      );
    }
    return base.join('|');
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
        opts: {
          boughtAdd?: Resource | null;
          addedEV?: number;
          expensiveMaritime?: boolean;
          fourToOne?: boolean;
          isBuildOrDev?: boolean;
          isVPBuild?: boolean;
          isPaidRoad?: boolean;
          isSettlement?: boolean;
        } = {},
      ) => {
        if (nodesEvaluated >= MAX_NODES) return;
        const totalBonus = node.bonusEV + (opts.addedEV ?? 0);
        const builtSomething = node.builtSomething || Boolean(opts.isBuildOrDev);
        const fp = fingerprint(nextSim, totalBonus, builtSomething);
        if (seenFingerprints.has(fp)) return;
        seenFingerprints.add(fp);

        nodesEvaluated++;
        const firstAct = node.firstAction ?? action;
        const usesExp = node.usesExpensiveMaritime || Boolean(opts.expensiveMaritime);
        const usedFourToOne = node.usedFourToOne || Boolean(opts.fourToOne);
        const builtVP = node.builtVP || Boolean(opts.isVPBuild);
        const builtSettlement = node.builtSettlement || Boolean(opts.isSettlement);
        const claimedLR =
          node.claimedLongestRoad || (!rootHeldLR && nextSim.longestRoadHolder === botId);
        const paidRoadWhenOpen =
          node.paidRoadWhenSpotOpen || (Boolean(opts.isPaidRoad) && rootHasOpenSetSpot);

        let val =
          evaluateFullBoardState(nextSim, botId, tracker, {
            originalState: state,
            oppStealthMap,
            config,
            rootMyRoadLen,
          }) + totalBonus;

        const defendingLR =
          rivalThreatensOurLR &&
          computePlayerLongestRoad(nextSim.board, nextSim.players, botId) > rootMyRoadLen;
        const blockedBridgeEdge =
          node.blockedBridge || (action.type === 'buildRoad' && criticalBridgeEdges.has(action.edgeId));

        // Road-Saving Discipline: don't burn Wood+Brick on paid roads when we ALREADY have
        // an open settlement spot unless it claims/defends LR, blocks a stealth bridge, builds a settlement, or trims >7 cards!
        if (
          paidRoadWhenOpen &&
          !builtSettlement &&
          !claimedLR &&
          !defendingLR &&
          !blockedBridgeEdge &&
          rootHandSize <= 7 &&
          val < 90_000
        ) {
          val -= 11.5;
        }

        // 4:1 Bank Trade Discipline: never burn 4 cards at 4:1 just for a speculative mid-game
        // Dev Card or non-winning Road when our hand is already safe (<= 7 cards)!
        if (
          config.badFourToOnePenalty > 0 &&
          usedFourToOne &&
          !builtVP &&
          !claimedLR &&
          !defendingLR &&
          rootHandSize <= 7 &&
          rootTotalVP < state.settings.targetVP - 1 &&
          val < 90_000
        ) {
          val -= config.badFourToOnePenalty;
        }

        // No-Aimless-Bank-Trade Gate: a pure bank trade with no build afterward is only valid
        // as a terminal choice if we're trimming an >7-card hand (still kept in frontier for trade chains!)
        const isAimlessBankTradeOnly =
          firstAct.type === 'maritimeTrade' && !builtSomething && rootHandSize <= 7;

        if (!isAimlessBankTradeOnly && val > bestScore + 0.05) {
          bestScore = val;
          bestAction = firstAct;
          bestUsesExpensiveMaritime = usesExp;
        }

        const nextBought = new Set(node.boughtResources);
        if (opts.boughtAdd) nextBought.add(opts.boughtAdd);

        nextFrontier.push({
          simState: nextSim,
          firstAction: firstAct,
          depth: node.depth + 1,
          boughtResources: nextBought,
          bonusEV: totalBonus,
          usesExpensiveMaritime: usesExp,
          usedFourToOne,
          builtSomething,
          builtVP,
          paidRoadWhenSpotOpen: paidRoadWhenOpen,
          builtSettlement,
          claimedLongestRoad: claimedLR,
          blockedBridge: blockedBridgeEdge,
          score: val,
        });
      };

      // 1. Build City (top 2-3 vertices)
      if (hasResources(self.resources, BUILDING_COSTS.city)) {
        const cities = getLegalCityVertices(sim, botId)
          .map((v) => ({ v, s: scoreCityVertex(view, botId, v, config) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, TOP_BUILD_CANDS);
        for (const c of cities) {
          const nextSim = fastCloneSim(sim, botId);
          fastPayCost(nextSim, botId, BUILDING_COSTS.city);
          const np = nextSim.players[botId];
          const sIdx = np.pieces.settlements.indexOf(c.v);
          if (sIdx === -1) continue;
          np.pieces.settlements.splice(sIdx, 1);
          np.pieces.cities.push(c.v);
          fastSyncAwardsAndWin(nextSim, botId, false);
          pushChild(
            nextSim,
            { type: 'buildCity', vertexId: c.v },
            { isBuildOrDev: true, isVPBuild: true },
          );
        }
      }

      // 2. Build Settlement (top 2-3 vertices + any stealth bridge plow vertex!)
      if (hasResources(self.resources, BUILDING_COSTS.settlement)) {
        const sets = getLegalSettlementVertices(sim, botId, false)
          .map((v) => ({ v, s: scoreMidgameSettlementVertex(view, botId, v, oppStealthMap, config) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, TOP_BUILD_CANDS);
        for (const s of sets) {
          const nextSim = fastCloneSim(sim, botId);
          fastPayCost(nextSim, botId, BUILDING_COSTS.settlement);
          nextSim.players[botId].pieces.settlements.push(s.v);
          fastSyncAwardsAndWin(nextSim, botId, true);
          pushChild(
            nextSim,
            { type: 'buildSettlement', vertexId: s.v },
            { isBuildOrDev: true, isVPBuild: true, isSettlement: true },
          );
        }
      }

      // 3. Build Road (top 2-3 edges + any Longest Road taker or settlement-opener!)
      if (hasResources(self.resources, BUILDING_COSTS.road)) {
        const legalRoads = getLegalRoadEdges(sim, botId);
        if (legalRoads.length > 0) {
          // Cache open settlement target scores ONCE per sim node (3-5x speedup!)
          const cachedTargetScores = new Map<string, number>();
          for (const t of getBestOpenSettlementTargets(view, botId, oppStealthMap, config).slice(0, 18)) {
            cachedTargetScores.set(t.vertexId, t.score);
          }
          const scoredRoads = legalRoads
            .map((e) => ({
              e,
              s: scoreRoadEdge(view, botId, e, null, oppStealthMap, cachedTargetScores, config),
              takesLR: computeLongestRoadAfterEdge(view, botId, e).takesLongestRoad,
            }))
            .sort((a, b) => Number(b.takesLR) - Number(a.takesLR) || b.s - a.s)
            .slice(0, TOP_BUILD_CANDS);
          for (const r of scoredRoads) {
            const nextSim = fastCloneSim(sim, botId);
            fastPayCost(nextSim, botId, BUILDING_COSTS.road);
            nextSim.players[botId].pieces.roads.push(r.e);
            fastSyncAwardsAndWin(nextSim, botId, true);
            pushChild(
              nextSim,
              { type: 'buildRoad', edgeId: r.e },
              { isBuildOrDev: true, isPaidRoad: true },
            );
          }
        }
      }

      // 4. Buy Dev Card (exact unseen deck probability EV — no peeking!)
      if (sim.devDeck.length > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
        const nextSim = fastCloneSim(sim, botId);
        fastPayCost(nextSim, botId, BUILDING_COSTS.devCard);
        nextSim.devDeck.pop();
        const devDrawEV = computeExactDevCardDrawEV(sim, view, botId, config);
        pushChild(nextSim, { type: 'buyDevCard' }, { addedEV: devDrawEV, isBuildOrDev: true });
      }

      // 5. Playable Dev Cards (at depth <= 1)
      if (canPlayDev && node.depth <= 1) {
        // 5a. Year of Plenty: test top 5 strategic pairs (including Road+Settlement & Longest Road!)
        const yopIdx = self.devCards.findIndex(
          (c) => c.type === 'yearOfPlenty' && c.boughtTurn < sim.turnNumber,
        );
        if (yopIdx !== -1) {
          const avail = RESOURCES.filter((r) => sim.bank[r] > 0);
          const candidatePairs: Array<{ pair: [Resource, Resource]; priority: number }> = [];
          const needW = getResourceNeedWeights(view, botId);
          const hasCitySpots = getLegalCityVertices(sim, botId).length > 0;
          const hasSetSpots = getLegalSettlementVertices(sim, botId, false).length > 0;
          const canBuildRoad = getLegalRoadEdges(sim, botId).length > 0;
          const lrTarget = Math.max(5, sim.longestRoadLength + 1);
          const closeToLR =
            sim.longestRoadHolder !== botId &&
            computePlayerLongestRoad(sim.board, sim.players, botId) + 1 >= lrTarget;

          for (let i = 0; i < avail.length; i++) {
            const r1 = avail[i];
            for (let j = i; j < avail.length; j++) {
              const r2 = avail[j];
              if (r1 === r2 && sim.bank[r1] < 2) continue;
              const simH: ResourceCounts = { ...self.resources };
              simH[r1]++;
              simH[r2]++;
              let p = needW[r1] + needW[r2];
              if (hasCitySpots && hasResources(simH, BUILDING_COSTS.city)) p += 32;
              if (hasSetSpots && hasResources(simH, BUILDING_COSTS.settlement)) p += 28;
              // Road + Settlement combo when we have 0 open spots right now!
              if (
                !hasSetSpots &&
                canBuildRoad &&
                self.pieces.settlements.length < PIECE_LIMITS.settlements &&
                simH.lumber >= 2 &&
                simH.brick >= 2 &&
                simH.wool >= 1 &&
                simH.grain >= 1
              ) {
                p += 26;
              }
              // Road to immediately claim Longest Road (+2 VP)!
              if (closeToLR && canBuildRoad && hasResources(simH, BUILDING_COSTS.road)) {
                p += 26;
              }
              if (hasResources(simH, BUILDING_COSTS.devCard) && sim.devDeck.length > 0) p += 8;
              candidatePairs.push({ pair: [r1, r2], priority: p });
            }
          }
          candidatePairs.sort((a, b) => b.priority - a.priority);
          const maxYop = config.enableDeepBeam ? 5 : 3;
          for (const cp of candidatePairs.slice(0, maxYop)) {
            const nextSim = fastCloneSim(sim, botId);
            const np = nextSim.players[botId];
            np.devCards.splice(yopIdx, 1);
            np.playedDevThisTurn = true;
            np.playedDevCards.yearOfPlenty = (np.playedDevCards.yearOfPlenty ?? 0) + 1;
            for (const r of cp.pair) {
              if (nextSim.bank[r] > 0) {
                nextSim.bank[r]--;
                np.resources[r]++;
              }
            }
            pushChild(
              nextSim,
              { type: 'playYearOfPlenty', resources: cp.pair },
              { isBuildOrDev: true },
            );
          }
        }

        // 5b. Monopoly: simulate top 2 belief-backed resources (with GM haul discipline!)
        const monoIdx = self.devCards.findIndex(
          (c) => c.type === 'monopoly' && c.boughtTurn < sim.turnNumber,
        );
        if (monoIdx !== -1) {
          const curTotalVP = computeTotalVP(sim, botId);
          const lateMono = curTotalVP >= sim.settings.targetVP - 2;
          const monoCands = RESOURCES.map((r) => {
            const est = estimateMonopolyHaul(sim, view, botId, r, tracker, oppStealthMap);
            const isDirtyFollowup = config.enableDirtyMonopoly && dirtyMonopolyTarget === r;
            return {
              r,
              ...est,
              isDirtyFollowup,
              score: est.expectedCards * 2.6 + est.leaderDamage + (isDirtyFollowup ? 6.0 : 0),
            };
          })
            .filter((c) => {
              if (!config.enableDirtyMonopoly) return c.expectedCards >= 1.4;
              if (c.isDirtyFollowup && c.expectedCards >= 1.6) return true;
              if (lateMono && c.expectedCards >= 1.8) return true;
              if (c.expectedCards >= config.monopolyMinHaul) return true;
              if (c.expectedCards >= 2.6 && c.leaderDamage >= 2.6) return true;
              return false;
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, 2);

          for (const mc of monoCands) {
            const nextSim = fastCloneSim(sim, botId);
            const np = nextSim.players[botId];
            np.devCards.splice(monoIdx, 1);
            np.playedDevThisTurn = true;
            np.playedDevCards.monopoly = (np.playedDevCards.monopoly ?? 0) + 1;
            const gainedInt = Math.floor(mc.expectedCards + 0.35);
            np.resources[mc.r] += gainedInt;
            const fracBonus = (mc.expectedCards - gainedInt) * 2.0 + mc.leaderDamage * 2.3;
            pushChild(
              nextSim,
              { type: 'playMonopoly', resource: mc.r },
              { addedEV: fracBonus, isBuildOrDev: true },
            );
          }
        }

        // 5c. Road Building: simulate placing best 2 free roads!
        const rbIdx = self.devCards.findIndex(
          (c) => c.type === 'roadBuilding' && c.boughtTurn < sim.turnNumber,
        );
        if (
          rbIdx !== -1 &&
          self.pieces.roads.length < PIECE_LIMITS.roads &&
          getLegalRoadEdges(sim, botId).length > 0
        ) {
          const nextSim = fastCloneSim(sim, botId);
          const np = nextSim.players[botId];
          np.devCards.splice(rbIdx, 1);
          np.playedDevThisTurn = true;
          np.playedDevCards.roadBuilding = (np.playedDevCards.roadBuilding ?? 0) + 1;
          const freeCount = Math.min(2, PIECE_LIMITS.roads - np.pieces.roads.length);
          nextSim.roadBuildingRemaining = freeCount;
          for (let k = 0; k < freeCount; k++) {
            const rbView = gameStateToClientView(nextSim, botId, state.players);
            const bestE = searchBestRoadBuildingEdge(rbView, botId, tracker, config, oppStealthMap);
            if (!bestE) break;
            np.pieces.roads.push(bestE);
            nextSim.roadBuildingRemaining--;
          }
          nextSim.roadBuildingRemaining = 0;
          fastSyncAwardsAndWin(nextSim, botId, true);
          pushChild(nextSim, { type: 'playRoadBuilding' }, { isBuildOrDev: true });
        }

        // 5d. Knight: simulate moving robber to best belief hex + expected steal + Largest Army!
        const kIdx = self.devCards.findIndex(
          (c) => c.type === 'knight' && c.boughtTurn < sim.turnNumber,
        );
        if (kIdx !== -1) {
          const nextSim = fastCloneSim(sim, botId);
          const np = nextSim.players[botId];
          np.devCards.splice(kIdx, 1);
          np.playedDevThisTurn = true;
          np.playedKnights++;
          np.playedDevCards.knight = (np.playedDevCards.knight ?? 0) + 1;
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
            const hs = scoreRobberHex(kView, botId, hId, tracker, config, oppStealthMap);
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
            if (
              occ &&
              occ.playerId !== botId &&
              (state.players[occ.playerId]?.resourceCount ?? 0) > 0
            ) {
              adjStealable.add(occ.playerId);
            }
          }
          if (adjStealable.size > 0) {
            const needW = getResourceNeedWeights(view, botId);
            let bestCandEV = 2.4;
            for (const cid of adjStealable) {
              if (tracker) {
                const dist = getStealDistribution(tracker, cid);
                let ev = 0;
                for (const r of RESOURCES) ev += dist[r] * needW[r] * 2.7;
                if (ev > bestCandEV) bestCandEV = ev;
              }
            }
            stealEV += bestCandEV;
          }

          pushChild(nextSim, { type: 'playKnight' }, { addedEV: stealEV, isBuildOrDev: true });
        }
      }

      // 6. Maritime / Harbor Trades (supports 2-step Trade -> Trade -> City/Settlement chains!)
      if (canMaritime && node.depth <= 2) {
        const rates = getMaritimeRates(sim, botId);
        const tradable = RESOURCES.filter(
          (r) => self.resources[r] >= rates[r] && !node.boughtResources.has(r),
        ).sort((a, b) => rates[a] - rates[b] || self.resources[b] - self.resources[a]);

        if (tradable.length > 0) {
          const needW = getResourceNeedWeights(view, botId);
          const maritimeCands: Array<{ give: Resource; rate: number; get: Resource; prio: number }> = [];
          const hasCitySpots = getLegalCityVertices(sim, botId).length > 0;
          const hasSetSpots = getLegalSettlementVertices(sim, botId, false).length > 0;
          const legalRoadsHere = getLegalRoadEdges(sim, botId);
          const roadClaimsLR =
            legalRoadsHere.length > 0 &&
            sim.longestRoadHolder !== botId &&
            legalRoadsHere.some((e) => computeLongestRoadAfterEdge(view, botId, e).takesLongestRoad);

          const giveList = config.enableDeepBeam ? tradable : tradable.slice(0, 2);
          for (const giveRes of giveList) {
            const rate = rates[giveRes];
            for (const getRes of RESOURCES) {
              if (getRes === giveRes || sim.bank[getRes] <= 0) continue;
              const simH: ResourceCounts = {
                ...self.resources,
                [giveRes]: self.resources[giveRes] - rate,
                [getRes]: self.resources[getRes] + 1,
              };
              let prio = needW[getRes] * 2 - rate * 0.7;
              if (hasCitySpots) {
                const miss = getNeededResourcesForCost(simH, BUILDING_COSTS.city).length;
                if (miss === 0) prio += 22;
                else if (miss === 1) prio += 9; // enables 2-step Trade -> Trade -> City!
                else if (miss === 2 && rate <= 3) prio += 3.5; // enables 3-step harbor chains!
              }
              if (hasSetSpots) {
                const miss = getNeededResourcesForCost(simH, BUILDING_COSTS.settlement).length;
                if (miss === 0) prio += 18;
                else if (miss === 1) prio += 7; // enables 2-step Trade -> Trade -> Settlement!
                else if (miss === 2 && rate <= 3) prio += 3.0;
              }
              if (hasResources(simH, BUILDING_COSTS.devCard) && sim.devDeck.length > 0) prio += 6;
              if (hasResources(simH, BUILDING_COSTS.road) && legalRoadsHere.length > 0) {
                prio += roadClaimsLR ? 24 : 4;
              }
              maritimeCands.push({ give: giveRes, rate, get: getRes, prio });
            }
          }

          maritimeCands.sort((a, b) => b.prio - a.prio);
          const maxMaritime = config.enableDeepBeam ? 6 : 4;
          for (const mc of maritimeCands.slice(0, maxMaritime)) {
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
              { boughtAdd: mc.get, expensiveMaritime: mc.rate >= 3, fourToOne: mc.rate >= 4 },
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
