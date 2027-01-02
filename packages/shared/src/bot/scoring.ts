import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { computePlayerLongestRoad } from '../rules/longestRoad.js';
import {
  clientStateToRuleState,
  getAllOccupiedEdges,
  getAllOccupiedVertices,
  getLegalRoadEdges,
  isDistanceRuleSatisfied,
} from '../rules/queries.js';
import { emptyResourceCounts } from '../rules/stateFactory.js';
import type {
  BoardData,
  ClientGameState,
  HarborType,
  PlayerPieces,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  estimateOpponentHiddenVP,
  getOpponentMaxPossibleVP,
  getOpponentUrgentNeeds,
  getStealDistribution,
  type CardTrackerState,
} from './tracker.js';
import { DEFAULT_BOT_CONFIG, type BotConfig } from './weights.js';

export interface ProductionProfile {
  pipsByResource: ResourceCounts;
  totalPips: number;
  distinctNumbers: Set<number>;
  distinctResources: Set<Resource>;
}

export interface VertexEvalInfo {
  pipsByResource: ResourceCounts;
  totalPips: number;
  distinctNumbers: Set<number>;
  distinctResources: Set<Resource>;
  harbor: HarborType | null;
}

const BASE_RESOURCE_WEIGHT: Record<Resource, number> = {
  grain: 1.24,
  ore: 1.22,
  brick: 1.12,
  lumber: 1.06,
  wool: 0.86,
};

/** Robber denial weights: prioritize opponent City resources (Ore + Grain) over expansion/wool! */
const ROBBER_RESOURCE_DENIAL_WEIGHT: Record<Resource, number> = {
  ore: 1.38,
  grain: 1.34,
  brick: 0.92,
  lumber: 0.88,
  wool: 0.78,
};

export function getVertexHarbor(board: BoardData, vertexId: string): HarborType | null {
  for (const h of board.harbors) {
    if (h.v1 === vertexId || h.v2 === vertexId) {
      return h.type;
    }
  }
  return null;
}

export function getVertexInfo(board: BoardData, vertexId: string): VertexEvalInfo {
  const pipsByResource = emptyResourceCounts();
  let totalPips = 0;
  const distinctNumbers = new Set<number>();
  const distinctResources = new Set<Resource>();

  for (const hexId of board.vertexToHexes[vertexId] ?? []) {
    const hex = board.hexes[hexId];
    if (!hex || !hex.numberToken) continue;
    const res = TERRAIN_TO_RESOURCE[hex.terrain];
    if (!res) continue;
    const pips = PIPS_BY_NUMBER[hex.numberToken] ?? 0;
    pipsByResource[res] += pips;
    totalPips += pips;
    distinctNumbers.add(hex.numberToken);
    distinctResources.add(res);
  }

  return {
    pipsByResource,
    totalPips,
    distinctNumbers,
    distinctResources,
    harbor: getVertexHarbor(board, vertexId),
  };
}

export function computeProductionProfile(
  board: BoardData,
  pieces: PlayerPieces,
  robberHexId?: string | null,
): ProductionProfile {
  const pipsByResource = emptyResourceCounts();
  let totalPips = 0;
  const distinctNumbers = new Set<number>();
  const distinctResources = new Set<Resource>();

  const addVertex = (vId: string, mult: number) => {
    for (const hexId of board.vertexToHexes[vId] ?? []) {
      if (robberHexId && hexId === robberHexId) continue;
      const hex = board.hexes[hexId];
      if (!hex || !hex.numberToken) continue;
      const res = TERRAIN_TO_RESOURCE[hex.terrain];
      if (!res) continue;
      const pips = (PIPS_BY_NUMBER[hex.numberToken] ?? 0) * mult;
      pipsByResource[res] += pips;
      totalPips += pips;
      distinctNumbers.add(hex.numberToken);
      distinctResources.add(res);
    }
  };

  for (const v of pieces.settlements) addVertex(v, 1);
  for (const v of pieces.cities) addVertex(v, 2);

  return { pipsByResource, totalPips, distinctNumbers, distinctResources };
}

export function computePublicVPFromClient(state: ClientGameState, playerId: string): number {
  const p = state.players[playerId];
  if (!p) return 0;
  let vp = p.pieces.settlements.length + p.pieces.cities.length * 2;
  if (state.longestRoadHolder === playerId) vp += 2;
  if (state.largestArmyHolder === playerId) vp += 2;
  return vp;
}

export function computeSelfTotalVP(state: ClientGameState): number {
  if (!state.self) return 0;
  const vpCards = state.self.devCards.filter((c) => c.type === 'vp').length;
  return computePublicVPFromClient(state, state.self.id) + vpCards;
}

export interface OpponentStealthThreat {
  currentRoadLen: number;
  maxRoadLenIn1: number;
  bestJumpIn1: number;
  /** True if 1 road connects two separate road segments (jump >= 2 = deliberate gap sandbagging!). */
  isGapBridge: boolean;
  /** Exact edge that creates the biggest 1-road jump (and steals/claims LR if `canStealLRIn1`). */
  bridgeEdgeId: string | null;
  /** Vertices touching `bridgeEdgeId` (plowing either with a settlement can break the bridge). */
  bridgeVertices: string[];
  canStealLRIn1: boolean;
  canStealLRIn2: boolean;
  canStealLAIn1: boolean;
  /** Estimated latent VP from imminent 1-road LR snipe / 1-knight LA snipe. */
  latentAwardVP: number;
}

/**
 * Detects sandbagging / stealth award snipes (e.g. leaving a 1-road gap in the middle of a road
 * network so visible Longest Road stays low until a last-turn +2/+3 VP burst win, or sitting
 * 1 Knight away from stealing Largest Army with unplayed dev cards).
 */
export function analyzeOpponentStealthThreats(
  state: ClientGameState,
  oppId: string,
  tracker?: CardTrackerState,
): OpponentStealthThreat {
  const empty: OpponentStealthThreat = {
    currentRoadLen: 0,
    maxRoadLenIn1: 0,
    bestJumpIn1: 0,
    isGapBridge: false,
    bridgeEdgeId: null,
    bridgeVertices: [],
    canStealLRIn1: false,
    canStealLRIn2: false,
    canStealLAIn1: false,
    latentAwardVP: 0,
  };
  const opp = state.players[oppId];
  if (!opp || state.phase === 'lobby' || state.phase === 'setup') return empty;

  const synth = clientStateToRuleState(state);
  const currentRoadLen = computePlayerLongestRoad(synth.board, synth.players, oppId);
  let maxRoadLenIn1 = currentRoadLen;
  let bridgeEdgeId: string | null = null;
  const neededForLR = Math.max(5, state.longestRoadLength + 1);

  if (
    state.longestRoadHolder !== oppId &&
    opp.pieces.roads.length >= 4 &&
    opp.pieces.roads.length < PIECE_LIMITS.roads
  ) {
    const oppLegalRoads = getLegalRoadEdges(synth, oppId);
    const baseOpp = synth.players[oppId];
    for (const eId of oppLegalRoads) {
      const clonedPlayers = {
        ...synth.players,
        [oppId]: {
          ...baseOpp,
          pieces: {
            ...baseOpp.pieces,
            roads: [...baseOpp.pieces.roads, eId],
          },
        },
      };
      const afterLen = computePlayerLongestRoad(synth.board, clonedPlayers, oppId);
      if (afterLen > maxRoadLenIn1) {
        maxRoadLenIn1 = afterLen;
        bridgeEdgeId = eId;
      }
    }
  }

  const bestJumpIn1 = Math.max(0, maxRoadLenIn1 - currentRoadLen);
  const isGapBridge = bestJumpIn1 >= 2;
  const canStealLRIn1 = state.longestRoadHolder !== oppId && maxRoadLenIn1 >= neededForLR;
  const canStealLRIn2 =
    !canStealLRIn1 &&
    state.longestRoadHolder !== oppId &&
    opp.pieces.roads.length <= PIECE_LIMITS.roads - 2 &&
    maxRoadLenIn1 >= neededForLR - 1;

  const neededForLA = Math.max(3, state.largestArmyCount + 1);
  const canStealLAIn1 =
    state.largestArmyHolder !== oppId &&
    opp.playedKnights + 1 >= neededForLA &&
    opp.devCardCount >= 1;

  let latentAwardVP = 0;
  if (canStealLRIn1) {
    const belief = tracker?.beliefs[oppId];
    const hasRoadCardsEst = belief
      ? belief.expected.lumber >= 0.75 && belief.expected.brick >= 0.75
      : opp.resourceCount >= 2;
    if (hasRoadCardsEst || (isGapBridge && opp.resourceCount >= 1)) {
      latentAwardVP += 2.0;
    } else if (isGapBridge) {
      latentAwardVP += 1.65;
    } else {
      latentAwardVP += 1.35;
    }
  } else if (canStealLRIn2) {
    latentAwardVP += opp.devCardCount >= 1 ? 1.2 : 0.75;
  }

  if (canStealLAIn1) {
    latentAwardVP += opp.devCardCount >= 2 ? 1.75 : 1.4;
  }

  const bridgeVertices =
    bridgeEdgeId && state.board.edgeToVertices[bridgeEdgeId]
      ? [...state.board.edgeToVertices[bridgeEdgeId]]
      : [];

  return {
    currentRoadLen,
    maxRoadLenIn1,
    bestJumpIn1,
    isGapBridge,
    bridgeEdgeId,
    bridgeVertices,
    canStealLRIn1,
    canStealLRIn2,
    canStealLAIn1,
    latentAwardVP,
  };
}

export function computeOpponentThreat(
  state: ClientGameState,
  oppId: string,
  botId: string,
  tracker?: CardTrackerState,
  precomputedStealth?: OpponentStealthThreat,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  if (oppId === botId) return -1000;
  const opp = state.players[oppId];
  if (!opp) return 0;

  const targetVP = state.settings.targetVP;
  const pubVP = computePublicVPFromClient(state, oppId);
  const estHiddenVP = tracker ? estimateOpponentHiddenVP(tracker, state, oppId) : 0;
  const stealth = precomputedStealth ?? analyzeOpponentStealthThreats(state, oppId, tracker);
  const estTotalVP = pubVP + estHiddenVP + stealth.latentAwardVP;
  const maxPossibleVP = getOpponentMaxPossibleVP(state, oppId, botId);
  const maxBurstVP =
    maxPossibleVP + (stealth.canStealLRIn1 ? 2 : 0) + (stealth.canStealLAIn1 ? 2 : 0);
  const vpToWin = Math.max(0, targetVP - estTotalVP);
  const profile = computeProductionProfile(state.board, opp.pieces);

  let threat =
    estTotalVP * 3.9 + profile.totalPips * 0.28 + opp.resourceCount * 0.35 + opp.devCardCount * 0.6;

  // Critical alert if opponent could literally burst-win on their next turn (hidden VP + stealth awards!)
  if (maxBurstVP >= targetVP) threat += 20;

  // Exponential urgency for leaders close to winning (including hidden VPs & stealth awards!)
  if (vpToWin <= 1.1) threat += 34;
  else if (vpToWin <= 2.1) threat += 19;
  else if (vpToWin <= 3.1) threat += 8;

  // Anti-sandbagging surge: explicitly expose deliberate 1-road gap bridges that steal Longest Road!
  if (stealth.canStealLRIn1) {
    threat += stealth.isGapBridge ? 9.5 : 4.5;
    if (pubVP + 2 >= targetVP - 1) {
      // 1 bridging road + 1 build = instant game win!
      threat += 18;
    }
  } else if (stealth.canStealLRIn2 && pubVP + 2 >= targetVP - 1) {
    threat += 5.5;
  }

  // Bonus if opponent is close to Largest Army
  if (opp.playedKnights >= 2 && state.largestArmyHolder !== oppId) {
    threat += stealth.canStealLAIn1 ? 7.5 : 3.5;
  }

  // Runaway production-monster awareness: shut down 2+ City / 25+ pip snowballs BEFORE they hit 8 VP!
  if (config.enableMonsterThreatRobber) {
    if (opp.pieces.cities.length >= 2) {
      threat += opp.pieces.cities.length * 3.2;
    }
    if (profile.totalPips >= 24) {
      threat += (profile.totalPips - 22) * 0.65;
    }
  }

  return threat;
}

export function getResourceNeedWeights(state: ClientGameState, botId: string): Record<Resource, number> {
  const self = state.self;
  const pieces = self?.pieces ?? state.players[botId]?.pieces ?? { settlements: [], cities: [], roads: [] };
  const profile = computeProductionProfile(state.board, pieces);
  const myVP = self ? computeSelfTotalVP(state) : computePublicVPFromClient(state, botId);
  const lateGame = myVP >= state.settings.targetVP - 4 || pieces.settlements.length >= 3;

  const weights: Record<Resource, number> = {
    grain: lateGame ? 1.45 : 1.2,
    ore: lateGame ? 1.5 : 1.1,
    brick: lateGame ? 0.85 : 1.15,
    lumber: lateGame ? 0.85 : 1.15,
    wool: lateGame ? 0.95 : 0.95,
  };

  // Boost resources we produce little or none of
  for (const r of RESOURCES) {
    const prod = profile.pipsByResource[r];
    if (prod === 0) weights[r] *= 1.55;
    else if (prod <= 3) weights[r] *= 1.25;
    else if (prod >= 9) weights[r] *= 0.85;
  }

  return weights;
}

function scoreHarborValue(harbor: HarborType | null, combinedPips: ResourceCounts, totalPips: number): number {
  if (!harbor) return 0;
  if (harbor === 'generic') {
    return 1.8 + Math.min(4.5, totalPips * 0.16);
  }
  const prod = combinedPips[harbor];
  // 2:1 port is strong when paired with solid production of that resource
  return 0.9 + prod * 0.65;
}

function estimateNearbyExpansionStats(
  state: ClientGameState,
  vertexIds: readonly string[],
  occupiedVertices: Map<string, unknown>,
): { best: number; second: number; count: number } {
  const board = state.board;
  const nearScores: number[] = [];
  const nearSeen = new Set<string>();

  for (const vertexId of vertexIds) {
    const ring1 = board.vertexToVertices[vertexId] ?? [];
    for (const v1 of ring1) {
      for (const v2 of board.vertexToVertices[v1] ?? []) {
        if (v2 === vertexId || nearSeen.has(v2)) continue;
        nearSeen.add(v2);
        if (!isDistanceRuleSatisfied(board, occupiedVertices, v2)) continue;
        const info = getVertexInfo(board, v2);
        const val = info.totalPips + (info.harbor ? 2.6 : 0) + info.distinctResources.size * 0.6;
        nearScores.push(val);
      }
    }
  }

  nearScores.sort((a, b) => b - a);
  return {
    best: nearScores[0] ?? 0,
    second: nearScores[1] ?? 0,
    count: nearScores.length,
  };
}

/**
 * Computes board-wide resource scarcity multipliers:
 * resources with fewer total pips on the map are much more valuable to lock up in setup!
 */
export function computeBoardScarcityMultipliers(board: BoardData): Record<Resource, number> {
  const totals = emptyResourceCounts();
  let sumAll = 0;
  for (const hId of board.hexOrder) {
    const h = board.hexes[hId];
    if (!h.numberToken) continue;
    const r = TERRAIN_TO_RESOURCE[h.terrain];
    if (!r) continue;
    const pips = PIPS_BY_NUMBER[h.numberToken] ?? 0;
    totals[r] += pips;
    sumAll += pips;
  }
  const avg = Math.max(1, sumAll / 5);
  const mults = emptyResourceCounts();
  for (const r of RESOURCES) {
    const ratio = totals[r] > 0 ? avg / totals[r] : 1.3;
    mults[r] = Math.max(0.85, Math.min(1.32, 0.72 + 0.28 * ratio));
  }
  return mults;
}

/**
 * Evaluates a player's entire opening empire (1 or 2 settlements) using proven
 * tournament opening features:
 * - Scarcity-weighted pips + resource diversity (`n_res`)
 * - Matched production pairs: `min(wood, brick)`, `min(wheat, ore)`, `min(sheep, wheat, ore)`
 * - Matching 2:1 port pips (`port2_pips`) + 3:1 port value
 * - Expansion corridor quality (`best_open`, `second_open`, `n_open`)
 * - Round-2 starting hand synergy!
 */
export function scoreOpeningEmpire(
  state: ClientGameState,
  settlementVertices: readonly string[],
  occupiedVertices: Map<string, unknown>,
  round2VertexId?: string | null,
): number {
  const board = state.board;
  const scarcity = computeBoardScarcityMultipliers(board);
  const pips = emptyResourceCounts();
  const numbers = new Set<number>();
  const resources = new Set<Resource>();
  const ports = new Set<HarborType>();
  let totalPips = 0;

  for (const vId of settlementVertices) {
    const info = getVertexInfo(board, vId);
    for (const r of RESOURCES) {
      pips[r] += info.pipsByResource[r];
    }
    totalPips += info.totalPips;
    for (const n of info.distinctNumbers) numbers.add(n);
    for (const r of info.distinctResources) resources.add(r);
    if (info.harbor) ports.add(info.harbor);
  }

  let score = 0;

  // 1. Scarcity- and role-weighted pips (Ore & Wheat highest, Sheep lowest)
  for (const r of RESOURCES) {
    score += pips[r] * BASE_RESOURCE_WEIGHT[r] * scarcity[r];
  }

  // 2. Resource diversity (strongest single predictor in opening logistic models!)
  score += resources.size * 3.1;
  if (settlementVertices.length >= 2) {
    if (resources.size === 5) score += 3.8;
    else if (resources.size === 4) score += 1.9;
    if (pips.grain === 0) score -= 4.2;
    if (pips.ore === 0 && pips.brick === 0) score -= 2.5;
  }

  // 3. Matched synergy engines: min(wood, brick), min(wheat, ore), min(sheep, wheat, ore)
  const woodBrickPair = Math.min(pips.lumber, pips.brick);
  const wheatOrePair = Math.min(pips.grain, pips.ore);
  const devTriple = Math.min(pips.wool, pips.grain, pips.ore);
  score += woodBrickPair * 0.95 + wheatOrePair * 0.92 + devTriple * 0.45;

  // 4. Number diversity (smooths turn-to-turn income)
  score += numbers.size * 0.42;

  // 5. Harbor synergy (port2_pips + generic 3:1)
  for (const h of ports) {
    score += scoreHarborValue(h, pips, totalPips) * 0.95;
  }

  // 6. Nearby expansion corridor (best_open, second_open, n_open 2 edges away)
  const exp = estimateNearbyExpansionStats(state, settlementVertices, occupiedVertices);
  score += exp.best * 0.24 + exp.second * 0.14 + Math.min(5, exp.count) * 0.45;

  // 7. Round 2 starting-hand synergy
  if (round2VertexId) {
    const r2 = getVertexInfo(board, round2VertexId);
    if (r2.pipsByResource.lumber > 0 && r2.pipsByResource.brick > 0) score += 2.3;
    if (r2.pipsByResource.ore > 0 && r2.pipsByResource.grain > 0 && r2.pipsByResource.wool > 0) {
      score += 1.7;
    }
    const productiveHexCount = (board.vertexToHexes[round2VertexId] ?? []).filter((hId) => {
      const h = board.hexes[hId];
      return h && h.terrain !== 'desert' && h.numberToken !== null;
    }).length;
    if (productiveHexCount <= 1) score -= 2.5;
  }

  return score;
}

export function scoreSetupSettlementVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
  isRound2: boolean,
): number {
  const synthState = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synthState);
  const nextOccupied = new Map(occupiedVerts);
  nextOccupied.set(vertexId, { playerId: botId, kind: 'settlement' });

  const existing = state.players[botId]?.pieces.settlements ?? [];
  const vertices = isRound2 ? [...existing, vertexId] : [vertexId];

  let score = scoreOpeningEmpire(
    state,
    vertices,
    nextOccupied,
    isRound2 ? vertexId : null,
  );

  // Penalize isolated 1-hex coastal spots in Round 1 unless paired with a monster port
  if (!isRound2) {
    const productiveHexCount = (state.board.vertexToHexes[vertexId] ?? []).filter((hId) => {
      const h = state.board.hexes[hId];
      return h && h.terrain !== 'desert' && h.numberToken !== null;
    }).length;
    if (productiveHexCount <= 1) {
      score -= 3.2;
    }
  }

  return score;
}

export function scoreMidgameSettlementVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
  oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const board = state.board;
  const info = getVertexInfo(board, vertexId);
  const player = state.players[botId];
  const pieces = player?.pieces ?? { settlements: [], cities: [], roads: [] };
  const profile = computeProductionProfile(board, pieces);
  const needWeights = getResourceNeedWeights(state, botId);

  let score = 0;
  for (const r of RESOURCES) {
    score += info.pipsByResource[r] * needWeights[r];
  }

  score += info.distinctResources.size * 1.1;
  score += info.distinctNumbers.size * 0.45;

  // Harbor synergy with existing + new production
  const combinedPips = emptyResourceCounts();
  let combinedTotal = 0;
  for (const r of RESOURCES) {
    combinedPips[r] = profile.pipsByResource[r] + info.pipsByResource[r];
    combinedTotal += combinedPips[r];
  }
  const harborMult = config.enableCityHarborSnowball ? 1.4 : 1.05;
  score += scoreHarborValue(info.harbor, combinedPips, combinedTotal) * harborMult;
  if (config.enableCityHarborSnowball && info.harbor === 'generic' && profile.totalPips >= 18) {
    // Extra urgency for first 3:1 port when our engine is producing heavily!
    const hasAnyPort = [...pieces.settlements, ...pieces.cities].some(
      (v) => getVertexHarbor(board, v) !== null,
    );
    if (!hasAnyPort) score += 3.2;
  }

  // Blocking value: does placing here split an opponent's road or sit right on their expansion?
  const synthState = clientStateToRuleState(state);
  const occupiedEdges = getAllOccupiedEdges(synthState);
  let oppEdgesTouching = 0;
  const oppEdgeCountByPlayer = new Map<string, number>();
  for (const eId of board.vertexToEdges[vertexId] ?? []) {
    const owner = occupiedEdges.get(eId);
    if (owner && owner !== botId) {
      oppEdgesTouching++;
      oppEdgeCountByPlayer.set(owner, (oppEdgeCountByPlayer.get(owner) ?? 0) + 1);
    }
  }
  if (oppEdgesTouching >= 2) {
    // Splits an opponent road chain!
    score += 4.5;
    for (const [oId, cnt] of oppEdgeCountByPlayer.entries()) {
      if (state.longestRoadHolder === oId) score += 5.0;
      if (config.enableActivePlowing && cnt >= 2 && state.phase !== 'setup') {
        // True road-network bisection: permanently breaks a 4+ road chain!
        const oRoadCount = state.players[oId]?.pieces.roads.length ?? 0;
        if (oRoadCount >= 5) score += 7.5 * config.plowAndBisectWeight;
        else if (oRoadCount >= 4) score += 4.2 * config.plowAndBisectWeight;
      }
    }
  } else if (oppEdgesTouching === 1) {
    score += 1.5;
    if (config.enableActivePlowing && state.phase !== 'setup') {
      // Direct plow: rival built a road right onto this vertex!
      const isHighValueSpot = info.totalPips >= 9 || info.harbor !== null;
      if (isHighValueSpot) {
        score += (4.5 + (info.harbor && info.harbor !== 'generic' ? 3.0 : 0)) * config.plowAndBisectWeight;
      }
    }
  } else if (config.enableActivePlowing && state.phase !== 'setup') {
    // 1-hop contested race detection: is an opponent road just 1 edge away from a prime spot?
    const isPrimeSpot = info.totalPips >= 10 || (info.harbor !== null && info.harbor !== 'generic');
    if (isPrimeSpot) {
      let rivalOneRoadAway = false;
      for (const eId of board.vertexToEdges[vertexId] ?? []) {
        if (occupiedEdges.has(eId)) continue;
        const [u, v] = board.edgeToVertices[eId];
        const nb = u === vertexId ? v : u;
        for (const e2 of board.vertexToEdges[nb] ?? []) {
          const o2 = occupiedEdges.get(e2);
          if (o2 && o2 !== botId) {
            rivalOneRoadAway = true;
            break;
          }
        }
        if (rivalOneRoadAway) break;
      }
      if (rivalOneRoadAway) {
        score += (2.8 + (info.harbor ? 1.8 : 0)) * config.plowAndBisectWeight;
      }
    }
  }

  // Anti-sandbagging plow bonus: building directly on a rival's 1-road LR bridge vertex splits their network!
  if (oppStealthMap && state.phase !== 'setup') {
    for (const [oId, stealth] of oppStealthMap.entries()) {
      if (oId === botId) continue;
      if ((stealth.canStealLRIn1 || stealth.isGapBridge) && stealth.bridgeVertices.includes(vertexId)) {
        score += stealth.canStealLRIn1 ? 11.5 : 5.5;
      }
    }
  }

  return score;
}

export function scoreCityVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const board = state.board;
  const info = getVertexInfo(board, vertexId);
  const needWeights = getResourceNeedWeights(state, botId);

  const ownedTwoToOne = new Set<Resource>();
  if (config.enableCityHarborSnowball) {
    const pieces = state.players[botId]?.pieces;
    if (pieces) {
      for (const v of [...pieces.settlements, ...pieces.cities]) {
        const h = getVertexHarbor(board, v);
        if (h && h !== 'generic') ownedTwoToOne.add(h);
      }
    }
  }

  let score = 0;
  for (const r of RESOURCES) {
    // Cities amplify ore/grain snowball AND matching 2:1 harbor wildcard engines!
    let cityMult = r === 'ore' || r === 'grain' ? 1.28 : 1.0;
    if (ownedTwoToOne.has(r)) cityMult = Math.max(cityMult, 1.48);
    score += info.pipsByResource[r] * needWeights[r] * cityMult;
  }
  score += info.distinctResources.size * 0.8;

  // Slight discount if currently blocked by robber and we don't hold a playable knight
  const touchesRobber = (board.vertexToHexes[vertexId] ?? []).includes(state.robberHexId);
  if (touchesRobber) {
    score -= config.enableCityHarborSnowball ? 2.2 : 1.2;
  }

  return score;
}

export interface OpenSettlementTarget {
  vertexId: string;
  score: number;
}

export function getBestOpenSettlementTargets(
  state: ClientGameState,
  botId: string,
  oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): OpenSettlementTarget[] {
  const synthState = clientStateToRuleState(state);
  const occupiedVertices = getAllOccupiedVertices(synthState);
  const targets: OpenSettlementTarget[] = [];

  for (const vId of state.board.vertexOrder) {
    if (!isDistanceRuleSatisfied(state.board, occupiedVertices, vId)) continue;
    targets.push({
      vertexId: vId,
      score: scoreMidgameSettlementVertex(state, botId, vId, oppStealthMap, config),
    });
  }

  targets.sort((a, b) => b.score - a.score);
  return targets;
}

/**
 * Computes shortest road distance (in additional edges to build) from a starting vertex
 * to every open distance-legal settlement vertex, respecting occupied edges and opponent buildings.
 */
function bfsRoadDistancesFromVertex(
  state: ClientGameState,
  botId: string,
  startVertexId: string,
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  occupiedEdges: Map<string, string>,
  maxDepth = 3,
): Map<string, number> {
  const dist = new Map<string, number>();
  const startOcc = occupiedVertices.get(startVertexId);
  if (startOcc && startOcc.playerId !== botId) return dist;

  dist.set(startVertexId, 0);
  const queue: Array<{ v: string; d: number }> = [{ v: startVertexId, d: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.d >= maxDepth) continue;
    for (const eId of state.board.vertexToEdges[cur.v] ?? []) {
      const edgeOwner = occupiedEdges.get(eId);
      // Can traverse unoccupied edges (cost +1) or own existing edges (cost +0)
      if (edgeOwner && edgeOwner !== botId) continue;
      const [v1, v2] = state.board.edgeToVertices[eId];
      const nextV = v1 === cur.v ? v2 : v1;
      const nextOcc = occupiedVertices.get(nextV);
      if (nextOcc && nextOcc.playerId !== botId) continue;

      const stepCost = edgeOwner === botId ? 0 : 1;
      const nextD = cur.d + stepCost;
      if (nextD > maxDepth) continue;
      const prevD = dist.get(nextV);
      if (prevD === undefined || nextD < prevD) {
        dist.set(nextV, nextD);
        queue.push({ v: nextV, d: nextD });
      }
    }
  }

  return dist;
}

export function computeLongestRoadAfterEdge(
  state: ClientGameState,
  botId: string,
  edgeId: string,
): { before: number; after: number; takesLongestRoad: boolean } {
  const synthState = clientStateToRuleState(state);
  const before = computePlayerLongestRoad(synthState.board, synthState.players, botId);

  const player = synthState.players[botId];
  if (!player) return { before: 0, after: 0, takesLongestRoad: false };

  const clonedPlayers = {
    ...synthState.players,
    [botId]: {
      ...player,
      pieces: {
        ...player.pieces,
        roads: [...player.pieces.roads, edgeId],
      },
    },
  };
  const after = computePlayerLongestRoad(synthState.board, clonedPlayers, botId);
  const currentHolder = state.longestRoadHolder;
  const currentLen = state.longestRoadLength;
  const takesLongestRoad =
    currentHolder !== botId && after >= 5 && (currentHolder === null || after > currentLen);

  return { before, after, takesLongestRoad };
}

export function scoreRoadEdge(
  state: ClientGameState,
  botId: string,
  edgeId: string,
  mustTouchVertexId?: string | null,
  oppStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
  precomputedTargetScores?: ReadonlyMap<string, number>,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const board = state.board;
  const synthState = clientStateToRuleState(state);
  const occupiedVertices = getAllOccupiedVertices(synthState);
  const occupiedEdges = getAllOccupiedEdges(synthState);
  const pair = board.edgeToVertices[edgeId];
  if (!pair) return -1000;

  let targetScores: ReadonlyMap<string, number>;
  if (precomputedTargetScores) {
    targetScores = precomputedTargetScores;
  } else {
    const built = new Map<string, number>();
    for (const t of getBestOpenSettlementTargets(state, botId, oppStealthMap, config).slice(0, 18)) {
      built.set(t.vertexId, t.score);
    }
    targetScores = built;
  }

  // Determine the outward endpoint(s) of this edge
  const endpoints = mustTouchVertexId
    ? pair.filter((v) => v !== mustTouchVertexId)
    : pair;

  // Simulate adding this edge
  const nextOccupiedEdges = new Map(occupiedEdges);
  nextOccupiedEdges.set(edgeId, botId);

  let bestTargetReach = 0;
  let immediateSettlementBonus = 0;

  for (const ep of endpoints) {
    // Check if this endpoint itself becomes a legal settlement spot!
    const directScore = targetScores.get(ep);
    if (directScore !== undefined) {
      immediateSettlementBonus = Math.max(immediateSettlementBonus, directScore * 1.35 + 6);
    }

    // BFS 1..3 edges from endpoint to top settlement targets
    const dists = bfsRoadDistancesFromVertex(
      state,
      botId,
      ep,
      occupiedVertices,
      nextOccupiedEdges,
      3,
    );
    for (const [vId, d] of dists.entries()) {
      const tScore = targetScores.get(vId);
      if (tScore === undefined) continue;
      // Discount steeply by remaining road hops needed
      const decay = d === 0 ? 1.25 : d === 1 ? 0.72 : d === 2 ? 0.35 : 0.14;
      const val = tScore * decay;
      if (val > bestTargetReach) bestTargetReach = val;
    }
  }

  let score = bestTargetReach + immediateSettlementBonus;

  // Longest Road valuation (only relevant post-setup)
  if (state.phase !== 'setup') {
    const lr = computeLongestRoadAfterEdge(state, botId, edgeId);
    const delta = lr.after - lr.before;
    if (lr.takesLongestRoad) {
      score += 24;
    } else if (delta > 0) {
      if (state.longestRoadHolder === botId) {
        // Defend Longest Road if close to opponents
        score += 4.5 * delta;
      } else if (lr.after >= 4) {
        score += 5.5 * delta;
      } else {
        score += 1.8 * delta;
      }
    }
  }

  // Slight bonus for pointing inland / toward higher-degree non-coastal hubs in setup
  if (mustTouchVertexId) {
    const outV = endpoints[0];
    if (outV) {
      const adjEdges = (board.vertexToEdges[outV] ?? []).filter((e) => !occupiedEdges.has(e)).length;
      score += adjEdges * 0.9;
    }
  }

  // Blocking rival road expansion at contested spots & stealth LR gap bridges!
  for (const ep of endpoints) {
    const hasOppRoad = (board.vertexToEdges[ep] ?? []).some((e) => {
      const o = occupiedEdges.get(e);
      return o !== undefined && o !== botId;
    });
    if (hasOppRoad && targetScores.has(ep)) {
      score += 3.5;
    }
  }

  if (oppStealthMap && state.phase !== 'setup') {
    for (const [oId, stealth] of oppStealthMap.entries()) {
      if (oId === botId) continue;
      if (stealth.bridgeEdgeId === edgeId && (stealth.canStealLRIn1 || stealth.isGapBridge)) {
        score += stealth.canStealLRIn1 ? 14.5 : 6.5;
      }
    }
  }

  return score;
}

function getDirectGoalResourceBonus(state: ClientGameState, botId: string): Record<Resource, number> {
  const bonus: Record<Resource, number> = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  const self = state.self;
  if (!self) return bonus;
  const hand = self.resources;

  // Huge premium for the exact card that finishes a City or Settlement!
  if (self.pieces.settlements.length > 0 && self.pieces.cities.length < PIECE_LIMITS.cities) {
    const miss = getNeededResourcesForCost(hand, BUILDING_COSTS.city);
    if (miss.length === 1) bonus[miss[0]] += 4.5;
    else if (miss.length === 2) for (const r of miss) bonus[r] += 1.4;
  }
  if (self.pieces.settlements.length < PIECE_LIMITS.settlements) {
    const miss = getNeededResourcesForCost(hand, BUILDING_COSTS.settlement);
    if (miss.length === 1) bonus[miss[0]] += 3.8;
    else if (miss.length === 2) for (const r of miss) bonus[r] += 1.1;
  }
  if (state.devDeckCount > 0) {
    const miss = getNeededResourcesForCost(hand, BUILDING_COSTS.devCard);
    if (miss.length === 1) bonus[miss[0]] += 1.5;
  }
  return bonus;
}

export function scoreRobberHex(
  state: ClientGameState,
  botId: string,
  hexId: string,
  tracker?: CardTrackerState,
  config: BotConfig = DEFAULT_BOT_CONFIG,
  precomputedStealthMap?: ReadonlyMap<string, OpponentStealthThreat>,
): number {
  const board = state.board;
  const hex = board.hexes[hexId];
  if (!hex || hexId === state.robberHexId) return -1e9;

  const synthState = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synthState);
  const pips = hex.numberToken ? (PIPS_BY_NUMBER[hex.numberToken] ?? 0) : 0;
  const res = TERRAIN_TO_RESOURCE[hex.terrain];
  const needWeights = getResourceNeedWeights(state, botId);
  const goalBonus = getDirectGoalResourceBonus(state, botId);

  // Cache per-opponent threat & stealth once for this hex
  const oppThreatCache = new Map<string, { threat: number; stealth: OpponentStealthThreat }>();
  const myTurnIdx = state.turnOrder.indexOf(botId);
  const nPlayers = state.turnOrder.length;

  let selfPenalty = 0;
  let oppImpact = 0;
  let bestStealScore = 0;
  const stealableOpps = new Set<string>();

  for (const vId of board.hexToVertices[hexId] ?? []) {
    const occ = occupiedVerts.get(vId);
    if (!occ) continue;
    const mult = occ.kind === 'city' ? 2 : 1;
    if (occ.playerId === botId) {
      selfPenalty += (26 + pips * 8.5) * mult;
    } else {
      let cached = oppThreatCache.get(occ.playerId);
      if (!cached) {
        const stealth =
          precomputedStealthMap?.get(occ.playerId) ??
          analyzeOpponentStealthThreats(state, occ.playerId, tracker);
        const threat = computeOpponentThreat(state, occ.playerId, botId, tracker, stealth, config);
        cached = { threat, stealth };
        oppThreatCache.set(occ.playerId, cached);
      }
      const { threat, stealth } = cached;
      // City-resource robber targeting (Ore & Grain weighted ~1.35x), PLUS high denial on Wood/Brick
      // if this opponent is sandbagging a 1-road Longest Road bridge!
      let denialMult = res ? ROBBER_RESOURCE_DENIAL_WEIGHT[res] : 0.5;
      if (stealth.canStealLRIn1 && (res === 'lumber' || res === 'brick')) {
        denialMult = 1.44;
      }
      // Turn-order urgency: prioritize locking down a dangerous leader who rolls immediately next!
      let turnOrderMult = 1.0;
      if (config.enableTurnOrderRobber && nPlayers > 1 && myTurnIdx !== -1 && threat >= 15) {
        const oIdx = state.turnOrder.indexOf(occ.playerId);
        if (oIdx !== -1) {
          const turnsUntilOpp = (oIdx - myTurnIdx + nPlayers) % nPlayers;
          if (turnsUntilOpp === 1) turnOrderMult = 1.18;
          else if (turnsUntilOpp === 2) turnOrderMult = 1.06;
        }
      }
      oppImpact += threat * (pips + 0.5) * mult * denialMult * turnOrderMult;

      // Belief-aware urgent blocking: huge bonus for blocking the exact resource a rival needs to build!
      if (tracker && res && pips > 0) {
        const oppNeeds = getOpponentUrgentNeeds(tracker, state, occ.playerId);
        if (oppNeeds[res] > 0) {
          oppImpact += oppNeeds[res] * pips * (2.8 + threat * 0.16) * mult;
        }
      }

      const opp = state.players[occ.playerId];
      if (opp && opp.resourceCount > 0) {
        stealableOpps.add(occ.playerId);
        let stealValue = threat * 1.4;
        if (tracker) {
          const dist = getStealDistribution(tracker, occ.playerId);
          let expCardVal = 0;
          for (const r of RESOURCES) {
            expCardVal += dist[r] * (needWeights[r] * 2.5 + goalBonus[r] * 4.5);
          }
          stealValue += expCardVal * 3.0;
        }
        if (stealValue > bestStealScore) bestStealScore = stealValue;
      }
    }
  }

  let stealBonus = 0;
  if (stealableOpps.size > 0) {
    stealBonus = 12 + bestStealScore;
    if (res) stealBonus += needWeights[res] * 1.8;
  }

  return oppImpact + stealBonus - selfPenalty;
}

export function chooseRobberVictim(
  state: ClientGameState,
  botId: string,
  tracker?: CardTrackerState,
): string {
  const candidates = state.robberCandidates;
  if (candidates.length <= 1) return candidates[0] ?? '';

  const needWeights = getResourceNeedWeights(state, botId);
  const goalBonus = getDirectGoalResourceBonus(state, botId);
  const myVP = computeSelfTotalVP(state);
  const nearWin = myVP >= state.settings.targetVP - 1;
  let bestId = candidates[0];
  let bestScore = -1e9;

  for (const oppId of candidates) {
    const opp = state.players[oppId];
    if (!opp) continue;
    let score = computeOpponentThreat(state, oppId, botId, tracker) * 2.6;

    if (tracker) {
      // Exact / Bayesian expected value of the card we will steal from oppId!
      const dist = getStealDistribution(tracker, oppId);
      let expectedStealUtility = 0;
      for (const r of RESOURCES) {
        // When 1 VP from winning, stealing the exact card that completes our winning City/Settlement dominates!
        const winGoalMult = nearWin ? 14.0 : 6.5;
        expectedStealUtility += dist[r] * (needWeights[r] * 3.2 + goalBonus[r] * winGoalMult);
      }
      score += expectedStealUtility * 4.0;
    } else {
      const profile = computeProductionProfile(state.board, opp.pieces, state.robberHexId);
      let neededShare = 0;
      if (profile.totalPips > 0) {
        for (const r of RESOURCES) {
          neededShare += (profile.pipsByResource[r] / profile.totalPips) * needWeights[r];
        }
      }
      score += neededShare * 4.0;
    }

    score += Math.min(6, opp.resourceCount) * 0.35;
    if (score > bestScore) {
      bestScore = score;
      bestId = oppId;
    }
  }

  return bestId;
}

export function getNeededResourcesForCost(
  hand: ResourceCounts,
  cost: Partial<ResourceCounts>,
): Resource[] {
  const missing: Resource[] = [];
  for (const r of RESOURCES) {
    const need = (cost[r] ?? 0) - hand[r];
    for (let i = 0; i < need; i++) missing.push(r);
  }
  return missing;
}

export function canBuildMorePieces(
  state: ClientGameState,
  botId: string,
  kind: 'settlement' | 'city' | 'road',
): boolean {
  const p = state.players[botId];
  if (!p) return false;
  if (kind === 'settlement') return p.pieces.settlements.length < PIECE_LIMITS.settlements;
  if (kind === 'city') return p.pieces.cities.length < PIECE_LIMITS.cities && p.pieces.settlements.length > 0;
  return p.pieces.roads.length < PIECE_LIMITS.roads;
}

export { BUILDING_COSTS };
