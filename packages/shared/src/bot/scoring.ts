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
  getOpponentUrgentNeeds,
  getStealDistribution,
  type CardTrackerState,
} from './tracker.js';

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
  grain: 1.18,
  ore: 1.12,
  brick: 1.08,
  lumber: 1.06,
  wool: 0.92,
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

export function computeOpponentThreat(
  state: ClientGameState,
  oppId: string,
  botId: string,
  tracker?: CardTrackerState,
): number {
  if (oppId === botId) return -1000;
  const opp = state.players[oppId];
  if (!opp) return 0;

  const targetVP = state.settings.targetVP;
  const pubVP = computePublicVPFromClient(state, oppId);
  const estHiddenVP = tracker ? estimateOpponentHiddenVP(tracker, state, oppId) : 0;
  const estTotalVP = pubVP + estHiddenVP;
  const vpToWin = Math.max(0, targetVP - estTotalVP);
  const profile = computeProductionProfile(state.board, opp.pieces);

  let threat =
    estTotalVP * 3.8 + profile.totalPips * 0.28 + opp.resourceCount * 0.35 + opp.devCardCount * 0.6;

  // Exponential urgency for leaders close to winning (including estimated hidden VP cards!)
  if (vpToWin <= 1.1) threat += 32;
  else if (vpToWin <= 2.1) threat += 18;
  else if (vpToWin <= 3.1) threat += 8;

  // Bonus if opponent is close to Largest Army
  if (opp.playedKnights >= 2 && state.largestArmyHolder !== oppId) {
    threat += 3.5;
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

function estimateNearbyExpansionValue(
  state: ClientGameState,
  vertexId: string,
  occupiedVertices: Map<string, unknown>,
): number {
  const board = state.board;
  let bestNeighbor = 0;

  // Check vertices 2 edges away (minimum legal settlement distance)
  const visited = new Set<string>([vertexId]);
  const ring1 = board.vertexToVertices[vertexId] ?? [];
  for (const v1 of ring1) visited.add(v1);

  for (const v1 of ring1) {
    for (const v2 of board.vertexToVertices[v1] ?? []) {
      if (visited.has(v2)) continue;
      visited.add(v2);
      if (!isDistanceRuleSatisfied(board, occupiedVertices, v2)) continue;
      const info = getVertexInfo(board, v2);
      const val = info.totalPips * 0.45 + (info.harbor ? 2.2 : 0) + info.distinctResources.size * 0.5;
      if (val > bestNeighbor) bestNeighbor = val;
    }
  }
  return bestNeighbor;
}

export function scoreSetupSettlementVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
  isRound2: boolean,
): number {
  const board = state.board;
  const info = getVertexInfo(board, vertexId);
  const synthState = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synthState);
  const player = state.players[botId];
  const existingPieces = player?.pieces ?? { settlements: [], cities: [], roads: [] };
  const existingProfile = computeProductionProfile(board, existingPieces);

  let score = 0;

  // Weighted pip score
  for (const r of RESOURCES) {
    score += info.pipsByResource[r] * BASE_RESOURCE_WEIGHT[r];
  }

  // Resource & number diversity on this vertex
  score += info.distinctResources.size * 1.4;
  score += info.distinctNumbers.size * 0.7;

  // Penalize touching fewer than 2 productive hexes unless huge pips + port
  const productiveHexCount = (board.vertexToHexes[vertexId] ?? []).filter((hId) => {
    const h = board.hexes[hId];
    return h && h.terrain !== 'desert' && h.numberToken !== null;
  }).length;
  if (productiveHexCount <= 1) {
    score -= 2.5;
  }

  if (!isRound2) {
    // Round 1: prioritize raw production, diversity, strong Ore/Grain/Brick/Lumber, and nearby expansion
    score += scoreHarborValue(info.harbor, info.pipsByResource, info.totalPips) * 0.5;
    score += estimateNearbyExpansionValue(state, vertexId, occupiedVerts) * 0.35;

    // Slight bonus for Brick+Lumber or Ore+Grain natural pairing
    if (info.pipsByResource.brick > 0 && info.pipsByResource.lumber > 0) score += 1.2;
    if (info.pipsByResource.ore > 0 && info.pipsByResource.grain > 0) score += 1.4;
  } else {
    // Round 2: strongly complement Round 1 settlement + starting hand synergy + harbor synergy
    const combinedPips = emptyResourceCounts();
    let combinedTotal = 0;
    const combinedNumbers = new Set(existingProfile.distinctNumbers);
    const combinedResources = new Set(existingProfile.distinctResources);

    for (const r of RESOURCES) {
      combinedPips[r] = existingProfile.pipsByResource[r] + info.pipsByResource[r];
      combinedTotal += combinedPips[r];
      if (info.pipsByResource[r] > 0) combinedResources.add(r);
    }
    for (const n of info.distinctNumbers) combinedNumbers.add(n);

    // Huge bonus for covering missing resources
    for (const r of RESOURCES) {
      if (existingProfile.pipsByResource[r] === 0 && info.pipsByResource[r] > 0) {
        score += 3.2 * BASE_RESOURCE_WEIGHT[r];
      }
    }

    // Bonus for hitting 4 or 5 distinct resources overall
    if (combinedResources.size === 5) score += 4.5;
    else if (combinedResources.size === 4) score += 2.5;

    // Penalty for having zero Grain or zero Ore+Brick+Lumber
    if (combinedPips.grain === 0) score -= 3.5;

    // Number diversity across both settlements
    const newNumbers = [...info.distinctNumbers].filter((n) => !existingProfile.distinctNumbers.has(n)).length;
    score += newNumbers * 0.9;

    // Starting hand synergy (round 2 grants 1 card per adjacent productive hex)
    const startsWithWood = info.pipsByResource.lumber > 0;
    const startsWithBrick = info.pipsByResource.brick > 0;
    const startsWithGrain = info.pipsByResource.grain > 0;
    const startsWithWool = info.pipsByResource.wool > 0;
    const startsWithOre = info.pipsByResource.ore > 0;
    if (startsWithWood && startsWithBrick) score += 2.2; // immediate road!
    if (startsWithOre && startsWithGrain && startsWithWool) score += 1.6; // immediate dev card!

    // Harbor synergy with combined production (including existing settlement's harbor if any)
    score += scoreHarborValue(info.harbor, combinedPips, combinedTotal) * 0.9;
    const existingHarbor = existingPieces.settlements[0]
      ? getVertexHarbor(board, existingPieces.settlements[0])
      : null;
    if (existingHarbor && existingHarbor !== 'generic') {
      score += info.pipsByResource[existingHarbor] * 0.5;
    }

    score += estimateNearbyExpansionValue(state, vertexId, occupiedVerts) * 0.3;
  }

  return score;
}

export function scoreMidgameSettlementVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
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
  score += scoreHarborValue(info.harbor, combinedPips, combinedTotal) * 1.05;

  // Blocking value: does placing here split an opponent's road or sit right on their expansion?
  const synthState = clientStateToRuleState(state);
  const occupiedEdges = getAllOccupiedEdges(synthState);
  let oppEdgesTouching = 0;
  const oppIds = new Set<string>();
  for (const eId of board.vertexToEdges[vertexId] ?? []) {
    const owner = occupiedEdges.get(eId);
    if (owner && owner !== botId) {
      oppEdgesTouching++;
      oppIds.add(owner);
    }
  }
  if (oppEdgesTouching >= 2) {
    // Splits an opponent road chain!
    score += 4.5;
    for (const oId of oppIds) {
      if (state.longestRoadHolder === oId) score += 5.0;
    }
  } else if (oppEdgesTouching === 1) {
    score += 1.5;
  }

  return score;
}

export function scoreCityVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
): number {
  const board = state.board;
  const info = getVertexInfo(board, vertexId);
  const needWeights = getResourceNeedWeights(state, botId);

  let score = 0;
  for (const r of RESOURCES) {
    // Cities amplify ore/grain snowball strongly
    const cityMult = r === 'ore' || r === 'grain' ? 1.25 : 1.0;
    score += info.pipsByResource[r] * needWeights[r] * cityMult;
  }
  score += info.distinctResources.size * 0.8;

  // Slight discount if currently blocked by robber and we don't hold a playable knight
  const touchesRobber = (board.vertexToHexes[vertexId] ?? []).includes(state.robberHexId);
  if (touchesRobber) {
    score -= 1.2;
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
): OpenSettlementTarget[] {
  const synthState = clientStateToRuleState(state);
  const occupiedVertices = getAllOccupiedVertices(synthState);
  const targets: OpenSettlementTarget[] = [];

  for (const vId of state.board.vertexOrder) {
    if (!isDistanceRuleSatisfied(state.board, occupiedVertices, vId)) continue;
    targets.push({
      vertexId: vId,
      score: scoreMidgameSettlementVertex(state, botId, vId),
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
): number {
  const board = state.board;
  const synthState = clientStateToRuleState(state);
  const occupiedVertices = getAllOccupiedVertices(synthState);
  const occupiedEdges = getAllOccupiedEdges(synthState);
  const pair = board.edgeToVertices[edgeId];
  if (!pair) return -1000;

  const targetScores = new Map<string, number>();
  for (const t of getBestOpenSettlementTargets(state, botId).slice(0, 18)) {
    targetScores.set(t.vertexId, t.score);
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

  // Blocking rival road expansion at contested spots
  for (const ep of endpoints) {
    const hasOppRoad = (board.vertexToEdges[ep] ?? []).some((e) => {
      const o = occupiedEdges.get(e);
      return o !== undefined && o !== botId;
    });
    if (hasOppRoad && targetScores.has(ep)) {
      score += 3.5;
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

  let selfPenalty = 0;
  let oppImpact = 0;
  let bestStealScore = 0;
  const stealableOpps = new Set<string>();

  for (const vId of board.hexToVertices[hexId] ?? []) {
    const occ = occupiedVerts.get(vId);
    if (!occ) continue;
    const mult = occ.kind === 'city' ? 2 : 1;
    if (occ.playerId === botId) {
      selfPenalty += (24 + pips * 8) * mult;
    } else {
      const threat = computeOpponentThreat(state, occ.playerId, botId, tracker);
      oppImpact += threat * (pips + 0.5) * mult;

      // Belief-aware urgent blocking: huge bonus for blocking the exact resource a rival needs to build!
      if (tracker && res && pips > 0) {
        const oppNeeds = getOpponentUrgentNeeds(tracker, state, occ.playerId);
        if (oppNeeds[res] > 0) {
          oppImpact += oppNeeds[res] * pips * (2.5 + threat * 0.14) * mult;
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
        expectedStealUtility += dist[r] * (needWeights[r] * 3.2 + goalBonus[r] * 6.5);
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
