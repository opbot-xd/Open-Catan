import {
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { createRng } from '../rng.js';
import {
  clientStateToRuleState,
  getAllOccupiedEdges,
  getAllOccupiedVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  isDistanceRuleSatisfied,
} from '../rules/queries.js';
import { emptyResourceCounts } from '../rules/stateFactory.js';
import type {
  BoardData,
  ClientGameState,
  HarborType,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  computeBoardScarcityMultipliers,
  getVertexHarbor,
  getVertexInfo,
} from './scoring.js';
import { DEFAULT_BOT_CONFIG, type BotConfig } from './weights.js';

export type SetupArchetype = 'ows' | 'road_expansion' | 'port_specialist' | 'balanced';

export type DraftSeatRole = 'first' | 'early' | 'middle' | 'late' | 'last';

export interface PortClusterOpportunity {
  resource: Resource;
  portVertices: string[];
  /** Best single inland/non-port vertex pips of `resource`. */
  bestClusterPips: number;
  /** Best total pips of `resource` achievable on the port vertex itself. */
  bestOnPortPips: number;
  /** Whether a 2-hop corridor exists from a >=5 pip cluster straight to this 2:1 port. */
  hasDirectCorridor: boolean;
  /** Combined opportunity strength score. */
  strength: number;
}

export interface BoardSetupAnalysis {
  pipsByResource: ResourceCounts;
  totalBoardPips: number;
  avgResourcePips: number;
  scarcityMultipliers: Record<Resource, number>;
  /**
   * Concentration / bottleneck score per resource (0..2.5):
   * high when a resource has very few strong hexes (>=4 pips) or low total pips,
   * meaning locking the sole top hex yields huge draft leverage.
   */
  bottleneckScore: Record<Resource, number>;
  /** Strongest hex ID(s) per resource (hexes with pips >= 4). */
  strongHexCount: Record<Resource, number>;
  maxHexPips: Record<Resource, number>;
  /** Player density relative to board size (high on 5-6p or tight boards). */
  congestionRatio: number;
  /** Best 2:1 port-cluster opportunities sorted strongest first. */
  portClusters: PortClusterOpportunity[];
  /** Board-level affinity for each strategic archetype. */
  archetypeAffinities: Record<SetupArchetype, number>;
  /** Primary board archetype before player-specific filtering. */
  dominantArchetype: SetupArchetype;
}

export interface SetupStrategyProfile {
  archetype: SetupArchetype;
  seatRole: DraftSeatRole;
  targetPortResource: Resource | null;
  resourceWeights: Record<Resource, number>;
  diversityWeight: number;
  fiveResBonus: number;
  fourResBonus: number;
  woodBrickPairWeight: number;
  wheatOrePairWeight: number;
  devTripleWeight: number;
  expansionWeight: number;
  portDirectWeight: number;
  portProjectedWeight: number;
  bottleneckWeight: number;
  sameHexPenalty: number;
  noGrainPenalty: number;
}

const ARCHETYPE_BASE_WEIGHTS: Record<SetupArchetype, Record<Resource, number>> = {
  ows: {
    ore: 1.44,
    grain: 1.42,
    wool: 1.12,
    brick: 0.78,
    lumber: 0.78,
  },
  road_expansion: {
    lumber: 1.32,
    brick: 1.3,
    grain: 1.16,
    wool: 0.9,
    ore: 0.88,
  },
  port_specialist: {
    grain: 1.18,
    ore: 1.14,
    lumber: 1.06,
    brick: 1.02,
    wool: 0.92,
  },
  balanced: {
    grain: 1.25,
    ore: 1.22,
    brick: 1.12,
    lumber: 1.08,
    wool: 0.88,
  },
};

export function classifyDraftSeat(state: ClientGameState, botId: string): DraftSeatRole {
  const n = state.turnOrder.length;
  const idx = state.turnOrder.indexOf(botId);
  if (n <= 1 || idx <= 0) return 'first';
  if (idx === n - 1) return 'last';
  if (n >= 4 && idx === n - 2) return 'late';
  if (n >= 5 && idx === 1) return 'early';
  return 'middle';
}

function getTwoHopVertices(board: BoardData, startVertexId: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v1 of board.vertexToVertices[startVertexId] ?? []) {
    for (const v2 of board.vertexToVertices[v1] ?? []) {
      if (v2 === startVertexId || seen.has(v2)) continue;
      seen.add(v2);
      out.push(v2);
    }
  }
  return out;
}

/**
 * Analyzes the entire Catan board topology once before/during setup to detect:
 * - Resource richness & hex concentration bottlenecks (e.g. sole strong Wheat or Ore)
 * - 2:1 Port-cluster engines (on-port OR 1-settlement-away corridors)
 * - Board congestion (3-4p vs 5-6p)
 * - Dominant strategic archetype affinities (OWS, Road/Expansion, Port Specialist, Balanced)
 */
export function analyzeBoardForSetup(state: ClientGameState): BoardSetupAnalysis {
  const board = state.board;
  const pipsByResource = emptyResourceCounts();
  const strongHexCount = emptyResourceCounts();
  const maxHexPips = emptyResourceCounts();
  const hexPipsList: Record<Resource, number[]> = {
    lumber: [],
    brick: [],
    wool: [],
    grain: [],
    ore: [],
  };

  let totalBoardPips = 0;
  let landHexCount = 0;
  for (const hId of board.hexOrder) {
    const h = board.hexes[hId];
    if (!h.numberToken) continue;
    const r = TERRAIN_TO_RESOURCE[h.terrain];
    if (!r) continue;
    landHexCount++;
    const pips = PIPS_BY_NUMBER[h.numberToken] ?? 0;
    pipsByResource[r] += pips;
    totalBoardPips += pips;
    hexPipsList[r].push(pips);
    if (pips >= 4) strongHexCount[r]++;
    if (pips > maxHexPips[r]) maxHexPips[r] = pips;
  }

  const avgResourcePips = Math.max(1, totalBoardPips / 5);
  const scarcityMultipliers = computeBoardScarcityMultipliers(board);

  // Concentration / bottleneck score: detects resources where almost all good production
  // sits on 1 hex (e.g. single 8 Wheat on the map -> massive monopoly value!)
  const bottleneckScore = emptyResourceCounts();
  for (const r of RESOURCES) {
    const sorted = hexPipsList[r].slice().sort((a, b) => b - a);
    const total = Math.max(1, pipsByResource[r]);
    const top1Share = (sorted[0] ?? 0) / total;
    const scarcityRatio = avgResourcePips / total;

    let score = 0;
    if (strongHexCount[r] === 1 && maxHexPips[r] >= 4) {
      // Classic single-strong-hex chokepoint!
      score += 1.25 + (maxHexPips[r] === 5 ? 0.45 : 0.15);
    } else if (strongHexCount[r] === 0 && maxHexPips[r] >= 3) {
      score += 0.9;
    } else if (strongHexCount[r] === 2 && scarcityRatio >= 1.1) {
      score += 0.55;
    }
    if (top1Share >= 0.42) {
      score += (top1Share - 0.35) * 1.4;
    }
    if (scarcityRatio > 1.12) {
      score += Math.min(0.6, (scarcityRatio - 1.12) * 1.5);
    }
    // Grain & Ore bottlenecks are the most punishing in Catan
    if (r === 'grain' || r === 'ore') score *= 1.22;
    bottleneckScore[r] = Math.min(2.5, score);
  }

  // Detect 2:1 Port-Cluster opportunities
  const portVertsByRes: Record<Resource, string[]> = {
    lumber: [],
    brick: [],
    wool: [],
    grain: [],
    ore: [],
  };
  for (const h of board.harbors) {
    if (h.type === 'generic') continue;
    portVertsByRes[h.type].push(h.v1, h.v2);
  }

  const bestVertexPipsByRes = emptyResourceCounts();
  for (const vId of board.vertexOrder) {
    const info = getVertexInfo(board, vId);
    for (const r of RESOURCES) {
      if (info.pipsByResource[r] > bestVertexPipsByRes[r]) {
        bestVertexPipsByRes[r] = info.pipsByResource[r];
      }
    }
  }

  const portClusters: PortClusterOpportunity[] = [];
  for (const r of RESOURCES) {
    const pVerts = portVertsByRes[r];
    if (pVerts.length === 0) continue;

    let bestOnPortPips = 0;
    let hasDirectCorridor = false;
    let bestCorridorPips = 0;

    for (const pv of pVerts) {
      const pvInfo = getVertexInfo(board, pv);
      if (pvInfo.pipsByResource[r] > bestOnPortPips) {
        bestOnPortPips = pvInfo.pipsByResource[r];
      }
      for (const nearV of getTwoHopVertices(board, pv)) {
        const nearInfo = getVertexInfo(board, nearV);
        const rp = nearInfo.pipsByResource[r];
        if (rp > bestCorridorPips) bestCorridorPips = rp;
        if (rp >= 5) hasDirectCorridor = true;
      }
    }

    const bestClusterPips = bestVertexPipsByRes[r];
    const richResource = pipsByResource[r] >= avgResourcePips * 1.08;
    const standoutRatio = pipsByResource[r] / avgResourcePips;
    let strength =
      bestClusterPips * 0.85 +
      bestOnPortPips * 0.65 +
      bestCorridorPips * 0.35 +
      (hasDirectCorridor ? 1.8 : 0) +
      (richResource ? 1.2 : 0) +
      Math.max(0, (standoutRatio - 1.0) * 4.0);

    portClusters.push({
      resource: r,
      portVertices: pVerts,
      bestClusterPips,
      bestOnPortPips,
      hasDirectCorridor,
      strength,
    });
  }
  portClusters.sort((a, b) => b.strength - a.strength);

  // Player congestion ratio (4p on 18 land hexes = 0.222; 6p on 28 land hexes = 0.214; 3p on 18 = 0.167)
  const playerCount = Math.max(1, state.turnOrder.length);
  const congestionRatio = playerCount / Math.max(1, landHexCount);

  // Compute board-level archetype affinities (all calibrated on a comparable ~0..12 scale)
  const owsPips = (pipsByResource.ore + pipsByResource.grain + pipsByResource.wool) / 3;
  const roadPips = (pipsByResource.lumber + pipsByResource.brick) / 2;
  const owsRatio = owsPips / avgResourcePips;
  const roadRatio = roadPips / avgResourcePips;
  const oreRatio = pipsByResource.ore / avgResourcePips;
  const grainRatio = pipsByResource.grain / avgResourcePips;

  const owsAffinity =
    (owsRatio - 0.94) * 20 +
    (oreRatio - 0.95) * 9 +
    (grainRatio - 0.95) * 7 +
    (congestionRatio >= 0.21 ? 1.8 : 0) +
    (strongHexCount.ore >= 2 && strongHexCount.grain >= 2 ? 1.8 : 0) -
    (strongHexCount.ore === 0 ? 5.5 : 0);

  const roadAffinity =
    (roadRatio - 0.94) * 20 +
    (1.04 - oreRatio) * 9 +
    (congestionRatio <= 0.19 ? 1.8 : 0) +
    (strongHexCount.lumber >= 2 && strongHexCount.brick >= 2 ? 1.8 : 0) -
    (strongHexCount.lumber === 0 || strongHexCount.brick === 0 ? 4.5 : 0);

  const topPort = portClusters[0];
  const secondPort = portClusters[1];
  const portLead = topPort && secondPort ? Math.max(0, topPort.strength - secondPort.strength) : 0;
  // Port specialist ONLY dominates when ONE resource has a true monster cluster (>=8p) + strong matching 2:1 port!
  const portAffinity =
    topPort && topPort.bestClusterPips >= 8
      ? Math.min(
          8.5,
          Math.max(-3, (topPort.strength - 13.5) * 0.75) +
            (topPort.hasDirectCorridor ? 1.4 : 0) +
            Math.min(2.0, portLead * 0.35),
        )
      : -4;

  // Balanced shines when neither OWS nor Road/Expansion heavily skews the map
  const skew = Math.abs(owsRatio - roadRatio);
  const balancedAffinity = 4.6 - skew * 14 + (strongHexCount.grain >= 1 && strongHexCount.ore >= 1 ? 1.2 : 0);

  const archetypeAffinities: Record<SetupArchetype, number> = {
    ows: owsAffinity,
    road_expansion: roadAffinity,
    port_specialist: portAffinity,
    balanced: balancedAffinity,
  };

  let dominantArchetype: SetupArchetype = 'balanced';
  let bestAff = -1e9;
  for (const arch of ['ows', 'road_expansion', 'port_specialist', 'balanced'] as const) {
    if (archetypeAffinities[arch] > bestAff) {
      bestAff = archetypeAffinities[arch];
      dominantArchetype = arch;
    }
  }

  return {
    pipsByResource,
    totalBoardPips,
    avgResourcePips,
    scarcityMultipliers,
    bottleneckScore,
    strongHexCount,
    maxHexPips,
    congestionRatio,
    portClusters,
    archetypeAffinities,
    dominantArchetype,
  };
}

/**
 * Builds a concrete `SetupStrategyProfile` for a specific archetype + seat role + optional port target.
 */
export function buildStrategyProfile(
  archetype: SetupArchetype,
  seatRole: DraftSeatRole,
  targetPortResource: Resource | null = null,
): SetupStrategyProfile {
  const weights: Record<Resource, number> = { ...ARCHETYPE_BASE_WEIGHTS[archetype] };
  if (archetype === 'port_specialist' && targetPortResource) {
    weights[targetPortResource] = Math.max(weights[targetPortResource], 1.48);
  }

  const isEarlySeat = seatRole === 'first' || seatRole === 'early';

  switch (archetype) {
    case 'ows':
      return {
        archetype,
        seatRole,
        targetPortResource: null,
        resourceWeights: weights,
        diversityWeight: 2.3,
        fiveResBonus: 2.0,
        fourResBonus: 1.4,
        woodBrickPairWeight: 0.45,
        wheatOrePairWeight: 1.38,
        devTripleWeight: 1.05,
        expansionWeight: 0.72,
        portDirectWeight: 0.95,
        portProjectedWeight: 0.85,
        bottleneckWeight: isEarlySeat ? 1.55 : 1.15,
        sameHexPenalty: 1.1, // Knights let OWS shrug off robber more easily
        noGrainPenalty: 5.5,
      };
    case 'road_expansion':
      return {
        archetype,
        seatRole,
        targetPortResource: null,
        resourceWeights: weights,
        diversityWeight: 2.95,
        fiveResBonus: 3.4,
        fourResBonus: 2.0,
        woodBrickPairWeight: 1.36,
        wheatOrePairWeight: 0.62,
        devTripleWeight: 0.3,
        expansionWeight: 1.42,
        portDirectWeight: 1.05,
        portProjectedWeight: 1.15,
        bottleneckWeight: isEarlySeat ? 1.3 : 1.0,
        sameHexPenalty: 2.6,
        noGrainPenalty: 4.5,
      };
    case 'port_specialist':
      return {
        archetype,
        seatRole,
        targetPortResource,
        resourceWeights: weights,
        diversityWeight: 2.05,
        fiveResBonus: 1.6,
        fourResBonus: 1.1,
        woodBrickPairWeight: 0.75,
        wheatOrePairWeight: 0.85,
        devTripleWeight: 0.4,
        expansionWeight: 1.05,
        portDirectWeight: 1.55,
        portProjectedWeight: 1.45,
        bottleneckWeight: isEarlySeat ? 1.25 : 0.95,
        sameHexPenalty: 2.3,
        noGrainPenalty: 3.2,
      };
    case 'balanced':
    default:
      return {
        archetype: 'balanced',
        seatRole,
        targetPortResource: null,
        resourceWeights: weights,
        diversityWeight: 3.15,
        fiveResBonus: 3.9,
        fourResBonus: 2.0,
        woodBrickPairWeight: 0.98,
        wheatOrePairWeight: 0.96,
        devTripleWeight: 0.5,
        expansionWeight: 1.0,
        portDirectWeight: 1.0,
        portProjectedWeight: 1.0,
        bottleneckWeight: isEarlySeat ? 1.5 : 1.1,
        sameHexPenalty: 2.2,
        noGrainPenalty: 4.4,
      };
  }
}

/**
 * Checks whether a specific 2:1 resource port still has at least one legal (or bot-owned) vertex.
 */
function isPortAccessibleForBot(
  board: BoardData,
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  botId: string,
  resource: Resource,
): boolean {
  for (const h of board.harbors) {
    if (h.type !== resource) continue;
    for (const pv of [h.v1, h.v2]) {
      const occ = occupiedVertices.get(pv);
      if (occ?.playerId === botId) return true;
      if (isDistanceRuleSatisfied(board, occupiedVertices, pv)) return true;
    }
  }
  return false;
}

/**
 * Selects the best feasible setup strategy profile for `botId` on the current board,
 * adapting dynamically to:
 * - Board archetype affinities (OWS vs Road/Expansion vs 2:1 Port Specialist vs Balanced)
 * - Already-placed settlements (e.g., R1 pick shapes R2 commitment!)
 * - Whether target 2:1 ports are still open
 * - Seat position in the snake draft
 */
function getOccupiedVerticesFromClient(
  state: ClientGameState,
): Map<string, { playerId: string; kind: 'settlement' | 'city' }> {
  const occupied = new Map<string, { playerId: string; kind: 'settlement' | 'city' }>();
  for (const p of Object.values(state.players)) {
    for (const v of p.pieces.settlements) {
      occupied.set(v, { playerId: p.id, kind: 'settlement' });
    }
    for (const v of p.pieces.cities) {
      occupied.set(v, { playerId: p.id, kind: 'city' });
    }
  }
  return occupied;
}

function getOccupiedEdgesFromClient(state: ClientGameState): Map<string, string> {
  const occupied = new Map<string, string>();
  for (const p of Object.values(state.players)) {
    for (const e of p.pieces.roads) {
      occupied.set(e, p.id);
    }
  }
  return occupied;
}

function getLegalSetupVerticesFast(
  board: BoardData,
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): string[] {
  const legal: string[] = [];
  for (const vId of board.vertexOrder) {
    if (isDistanceRuleSatisfied(board, occupiedVertices, vId)) {
      legal.push(vId);
    }
  }
  return legal;
}

export function selectSetupStrategy(
  state: ClientGameState,
  botId: string,
  analysis: BoardSetupAnalysis = analyzeBoardForSetup(state),
  overrideSettlements?: readonly string[],
): SetupStrategyProfile {
  const seatRole = classifyDraftSeat(state, botId);
  const occupied = getOccupiedVerticesFromClient(state);
  const mySetts = overrideSettlements ?? state.players[botId]?.pieces.settlements ?? [];

  // Find best still-accessible 2:1 port cluster
  const openPortCluster =
    analysis.portClusters.find((pc) => isPortAccessibleForBot(state.board, occupied, botId, pc.resource)) ??
    null;

  // Start from board-level affinities
  const scores: Record<SetupArchetype, number> = {
    ows: analysis.archetypeAffinities.ows,
    road_expansion: analysis.archetypeAffinities.road_expansion,
    port_specialist: openPortCluster ? analysis.archetypeAffinities.port_specialist : -100,
    balanced: analysis.archetypeAffinities.balanced,
  };

  // Seat adjustments:
  // - Last pick has guaranteed back-to-back combo precision -> huge boost for Port Specialist & OWS!
  if (seatRole === 'last') {
    if (openPortCluster && openPortCluster.strength >= 12) scores.port_specialist += 2.6;
    scores.ows += 1.0;
  } else if (seatRole === 'first') {
    // 1st pick rarely wants to commit to a coastal 2:1 port on Pick 1 unless truly insane
    scores.port_specialist -= 2.2;
    scores.balanced += 0.8;
  }

  // If Round 1 settlement is already placed, pivot strategy to match what R1 naturally built!
  if (mySetts.length >= 1) {
    const pips = emptyResourceCounts();
    const ports = new Set<HarborType>();
    for (const v of mySetts) {
      const info = getVertexInfo(state.board, v);
      for (const r of RESOURCES) pips[r] += info.pipsByResource[r];
      if (info.harbor) ports.add(info.harbor);
    }

    const owsSum = pips.ore + pips.grain + pips.wool;
    const roadSum = pips.lumber + pips.brick;
    if (pips.ore >= 4 && pips.grain >= 3) scores.ows += 4.2 + (owsSum - roadSum) * 0.35;
    if (pips.lumber >= 4 && pips.brick >= 4) scores.road_expansion += 4.0 + (roadSum - owsSum) * 0.35;

    // Check if our R1 already sits on a high-pip resource whose 2:1 port is open (or sits on the port!)
    let bestPersonalPortRes: Resource | null = openPortCluster?.resource ?? null;
    let bestPersonalPortBoost = 0;
    for (const r of RESOURCES) {
      if (!isPortAccessibleForBot(state.board, occupied, botId, r)) continue;
      if (ports.has(r)) {
        const boost = 6.0 + pips[r] * 0.6;
        if (boost > bestPersonalPortBoost) {
          bestPersonalPortBoost = boost;
          bestPersonalPortRes = r;
        }
      } else if (pips[r] >= 6) {
        // Check if matching 2:1 port is directly 2 hops away or easily pairable in R2
        let nearPort = false;
        for (const v of mySetts) {
          for (const nearV of getTwoHopVertices(state.board, v)) {
            if (getVertexHarbor(state.board, nearV) === r && isDistanceRuleSatisfied(state.board, occupied, nearV)) {
              nearPort = true;
            }
          }
        }
        const boost = (pips[r] - 4) * 1.15 + (nearPort ? 3.2 : 0.8);
        if (boost > bestPersonalPortBoost) {
          bestPersonalPortBoost = boost;
          bestPersonalPortRes = r;
        }
      }
    }

    if (bestPersonalPortBoost > 0 && bestPersonalPortRes) {
      scores.port_specialist = Math.max(scores.port_specialist, 2.0) + bestPersonalPortBoost;
      let chosen: SetupArchetype = 'balanced';
      let bestS = -1e9;
      for (const a of ['ows', 'road_expansion', 'port_specialist', 'balanced'] as const) {
        if (scores[a] > bestS) {
          bestS = scores[a];
          chosen = a;
        }
      }
      return buildStrategyProfile(chosen, seatRole, chosen === 'port_specialist' ? bestPersonalPortRes : null);
    }
  }

  let chosen: SetupArchetype = 'balanced';
  let bestS = -1e9;
  for (const a of ['ows', 'road_expansion', 'port_specialist', 'balanced'] as const) {
    if (scores[a] > bestS) {
      bestS = scores[a];
      chosen = a;
    }
  }
  return buildStrategyProfile(
    chosen,
    seatRole,
    chosen === 'port_specialist' ? (openPortCluster?.resource ?? null) : null,
  );
}

/**
 * Evaluates both direct harbors AND 1-settlement-away (2-edge) projected harbor corridors!
 * Also checks whether an opponent is already contesting that harbor spot.
 */
function computeProjectedPortSynergy(
  state: ClientGameState,
  botId: string,
  settlementVertices: readonly string[],
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  occupiedEdges: Map<string, string>,
  pips: ResourceCounts,
  totalPips: number,
  ownedPorts: ReadonlySet<HarborType>,
  hasTurn1RoadHand: boolean,
  profile: SetupStrategyProfile,
): number {
  const board = state.board;
  let bestProjected = 0;
  let secondProjected = 0;
  const seenTargets = new Set<string>();

  for (const vId of settlementVertices) {
    for (const v1 of board.vertexToVertices[vId] ?? []) {
      const occ1 = occupiedVertices.get(v1);
      if (occ1 && occ1.playerId !== botId) continue;

      for (const v2 of board.vertexToVertices[v1] ?? []) {
        if (v2 === vId || seenTargets.has(v2)) continue;
        seenTargets.add(v2);
        if (!isDistanceRuleSatisfied(board, occupiedVertices, v2)) continue;

        const harbor = getVertexHarbor(board, v2);
        if (!harbor || ownedPorts.has(harbor)) continue;

        // Check if an opponent already has a settlement 2 hops away from this harbor (race!)
        let contested = false;
        for (const oppNear of getTwoHopVertices(board, v2)) {
          const o = occupiedVertices.get(oppNear);
          if (o && o.playerId !== botId) {
            contested = true;
            break;
          }
        }
        // Check if an opponent road already touches v1 or v2
        const oppRoadOnPath = (board.vertexToEdges[v2] ?? []).some((e) => {
          const owner = occupiedEdges.get(e);
          return owner !== undefined && owner !== botId;
        });

        const v2Info = getVertexInfo(board, v2);
        let rawVal = 0;
        if (harbor === 'generic') {
          rawVal = 1.4 + Math.min(3.8, (totalPips + v2Info.totalPips) * 0.14);
        } else {
          const matchingPips = pips[harbor] + v2Info.pipsByResource[harbor];
          if (matchingPips >= 4) {
            rawVal = 1.3 + matchingPips * 0.62;
            if (profile.targetPortResource === harbor) {
              rawVal *= 1.35;
            }
          } else {
            rawVal = 0.4 + matchingPips * 0.25;
          }
        }

        // Add slight value for the pips on the harbor vertex itself
        rawVal += v2Info.totalPips * 0.16;

        // Race / tempo adjustment
        let reachMult = 0.64; // 1 road + 1 settlement away
        if (oppRoadOnPath) reachMult *= 0.4;
        else if (contested) reachMult *= hasTurn1RoadHand ? 0.92 : 0.62;
        else if (hasTurn1RoadHand) reachMult *= 1.15;

        const val = rawVal * reachMult;
        if (val > bestProjected) {
          secondProjected = bestProjected;
          bestProjected = val;
        } else if (val > secondProjected) {
          secondProjected = val;
        }
      }
    }
  }

  return (bestProjected + secondProjected * 0.35) * profile.portProjectedWeight;
}

/**
 * Evaluates expansion corridors 2 edges away from `settlementVertices`.
 */
function computeCorridorQuality(
  board: BoardData,
  settlementVertices: readonly string[],
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): { best: number; second: number; count: number; contestedBest: boolean } {
  const nearScores: Array<{ val: number; contested: boolean }> = [];
  const seen = new Set<string>();

  for (const vertexId of settlementVertices) {
    for (const v2 of getTwoHopVertices(board, vertexId)) {
      if (seen.has(v2)) continue;
      seen.add(v2);
      if (!isDistanceRuleSatisfied(board, occupiedVertices, v2)) continue;
      const info = getVertexInfo(board, v2);
      const val = info.totalPips + (info.harbor ? 2.8 : 0) + info.distinctResources.size * 0.65;

      let contested = false;
      for (const n2 of getTwoHopVertices(board, v2)) {
        if (settlementVertices.includes(n2)) continue;
        if (occupiedVertices.has(n2)) {
          contested = true;
          break;
        }
      }
      nearScores.push({ val, contested });
    }
  }

  nearScores.sort((a, b) => b.val - a.val);
  return {
    best: nearScores[0]?.val ?? 0,
    second: nearScores[1]?.val ?? 0,
    count: nearScores.length,
    contestedBest: nearScores[0]?.contested ?? false,
  };
}

/**
 * Board-adaptive, strategy-aware opening empire evaluator (1 or 2 settlements).
 */
export function scoreStrategicOpeningEmpire(
  state: ClientGameState,
  botId: string,
  settlementVertices: readonly string[],
  occupiedVertices: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  analysis: BoardSetupAnalysis,
  profile: SetupStrategyProfile,
  round2VertexId?: string | null,
  occupiedEdges?: Map<string, string>,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const board = state.board;
  const occEdges = occupiedEdges ?? getOccupiedEdgesFromClient(state);

  const pips = emptyResourceCounts();
  const numbers = new Set<number>();
  const resources = new Set<Resource>();
  const ports = new Set<HarborType>();
  const hexCounts = new Map<string, number>();
  let totalPips = 0;

  for (const vId of settlementVertices) {
    const info = getVertexInfo(board, vId);
    for (const r of RESOURCES) pips[r] += info.pipsByResource[r];
    totalPips += info.totalPips;
    for (const n of info.distinctNumbers) numbers.add(n);
    for (const r of info.distinctResources) resources.add(r);
    if (info.harbor) ports.add(info.harbor);

    for (const hId of board.vertexToHexes[vId] ?? []) {
      hexCounts.set(hId, (hexCounts.get(hId) ?? 0) + 1);
    }
  }

  let score = 0;

  // 1. Strategy- & scarcity-weighted production pips (PIPS ARE KING IN CATAN OPENINGS!)
  for (const r of RESOURCES) {
    const owsResMult =
      r === 'ore' || r === 'grain'
        ? 1.0 + (config.setupOwsWeight - 1.0) * 0.28
        : r === 'wool'
          ? 1.0 + (config.setupOwsWeight - 1.0) * 0.12
          : 1.0;
    score +=
      pips[r] *
      config.setupPipWeight *
      profile.resourceWeights[r] *
      analysis.scarcityMultipliers[r] *
      owsResMult;
  }

  // 2. Bottleneck / Monopoly Lock bonus: reward securing the scarce/concentrated top hexes!
  for (const [hId, count] of hexCounts.entries()) {
    const h = board.hexes[hId];
    if (!h || !h.numberToken) continue;
    const r = TERRAIN_TO_RESOURCE[h.terrain];
    if (!r) continue;
    const hPips = PIPS_BY_NUMBER[h.numberToken] ?? 0;
    if (hPips >= 4 && analysis.bottleneckScore[r] >= 0.7) {
      score += analysis.bottleneckScore[r] * (hPips / 5) * 1.45 * profile.bottleneckWeight;
    }

    // 3. Robber-Magnet Risk & Co-Ownership Logic
    if (count >= 2 && hPips >= 4) {
      // Both settlements on the exact same strong hex -> one robber kills both!
      score -= (hPips - 2.0) * profile.sameHexPenalty * 1.35;
    } else if (hPips === 5) {
      const hasCoOwner = (board.hexToVertices[hId] ?? []).some((v) => {
        const occ = occupiedVertices.get(v);
        return occ !== undefined && occ.playerId !== botId;
      });
      if (hasCoOwner) {
        score += 0.85;
      }
    }
  }

  // 4. Pip-weighted Soft Resource Diversity (a 1-pip '2' or '12' only counts 0.33, NEVER baits over high-pip spots!)
  let effectiveResCount = 0;
  for (const r of RESOURCES) {
    effectiveResCount += Math.min(1, pips[r] / 3.0);
  }
  score += effectiveResCount * profile.diversityWeight * config.setupDiversityWeight;

  if (settlementVertices.length >= 2) {
    if (effectiveResCount >= 4.4) score += profile.fiveResBonus;
    else if (effectiveResCount >= 3.4) score += profile.fourResBonus;

    // Critical Missing-Resource Guards ("No Wheat = Defeat"!)
    const hasMonsterPort =
      profile.targetPortResource !== null &&
      ports.has(profile.targetPortResource) &&
      pips[profile.targetPortResource] >= 9;

    if (pips.grain === 0) {
      score -= hasMonsterPort ? 4.0 : Math.max(9.5, profile.noGrainPenalty * 1.8);
    } else if (pips.grain <= 2 && !hasMonsterPort) {
      score -= 3.8;
    }
    if (pips.ore === 0 && pips.brick === 0 && !hasMonsterPort) {
      score -= 6.5;
    }
    // Can neither expand (no wood/brick) nor run OWS (weak ore/grain)
    if (
      pips.lumber === 0 &&
      pips.brick === 0 &&
      (pips.ore < 4 || pips.grain < 4) &&
      !hasMonsterPort
    ) {
      score -= 5.0;
    }

    // OWS commitment bonus: strong Ore + Wheat + Sheep core
    if (profile.archetype === 'ows' && pips.ore >= 4 && pips.grain >= 4 && pips.wool >= 3) {
      score += 3.2;
    }
    // Port specialist commitment bonus ONLY when genuinely stacking >=8 pips of that resource!
    if (
      profile.archetype === 'port_specialist' &&
      profile.targetPortResource !== null &&
      ports.has(profile.targetPortResource) &&
      pips[profile.targetPortResource] >= 8
    ) {
      score += 2.6 + (pips[profile.targetPortResource] - 8) * 0.75;
    }
  }

  // 5. Matched synergy engines (balanced so they complement pips rather than overriding a 4-pip gap!)
  const woodBrickPair = Math.min(pips.lumber, pips.brick);
  const wheatOrePair = Math.min(pips.grain, pips.ore);
  const devTriple = Math.min(pips.wool, pips.grain, pips.ore);
  score +=
    woodBrickPair * profile.woodBrickPairWeight * 0.9 +
    wheatOrePair * profile.wheatOrePairWeight * 0.95 * config.setupOwsWeight +
    devTriple * profile.devTripleWeight * 0.85 * config.setupOwsWeight;

  // 6. Number diversity & red-number (6 + 8) coverage
  score += numbers.size * 1.05;
  if (numbers.has(6) && numbers.has(8)) {
    score += 1.6;
  }
  if (settlementVertices.length >= 2 && numbers.size <= 3 && totalPips >= 14) {
    score -= 2.0;
  }

  // 7. Direct Harbor Synergy (strictly gated on actual matching production so weak coastal ports NEVER beat 10-12p inland spots!)
  for (const h of ports) {
    let hVal = 0;
    if (h === 'generic') {
      hVal = 1.4 + Math.min(3.8, totalPips * 0.14);
    } else {
      const matchingPips = pips[h];
      if (matchingPips >= 7) {
        hVal = 1.2 + (matchingPips - 4) * 0.72;
        if (profile.targetPortResource === h) hVal *= 1.15;
      } else if (matchingPips >= 4) {
        hVal = 0.6 + (matchingPips - 3) * 0.35;
      } else {
        hVal = 0.15;
      }
    }
    score += hVal * Math.min(1.2, profile.portDirectWeight) * config.setupPortWeight;
  }

  // 8. Penalize desert/1-hex/2-hex low-yield vertices cleanly!
  for (const vId of settlementVertices) {
    const hexIds = board.vertexToHexes[vId] ?? [];
    let productiveHexCount = 0;
    let touchesDesert = false;
    for (const hId of hexIds) {
      const h = board.hexes[hId];
      if (!h) continue;
      if (h.terrain === 'desert') touchesDesert = true;
      else if (h.numberToken !== null) productiveHexCount++;
    }
    if (touchesDesert) {
      score -= vId === round2VertexId ? 3.2 : 2.2;
    }
    if (productiveHexCount <= 1) {
      const vHarbor = getVertexHarbor(board, vId);
      const isTrueMonsterPort =
        vHarbor !== null && vHarbor !== 'generic' && pips[vHarbor] >= 10;
      score -= isTrueMonsterPort ? 4.5 : vId === round2VertexId ? 10.5 : 13.0;
    } else if (productiveHexCount === 2 && vId === round2VertexId) {
      // Round 2 on a 2-hex coast only gives 2 starting cards instead of 3!
      score -= 1.8;
    }
  }

  // 9. Round-2 Starting-Hand Tempo
  const r2Info = round2VertexId ? getVertexInfo(board, round2VertexId) : null;
  const hasTurn1RoadHand = Boolean(
    r2Info && r2Info.pipsByResource.lumber > 0 && r2Info.pipsByResource.brick > 0,
  );
  const hasTurn1DevHand = Boolean(
    r2Info &&
      r2Info.pipsByResource.ore > 0 &&
      r2Info.pipsByResource.grain > 0 &&
      r2Info.pipsByResource.wool > 0,
  );

  // 10. 1-Settlement-Away Projected Port Corridor Synergy!
  score +=
    computeProjectedPortSynergy(
      state,
      botId,
      settlementVertices,
      occupiedVertices,
      occEdges,
      pips,
      totalPips,
      ports,
      hasTurn1RoadHand,
      profile,
    ) * config.setupPortWeight;

  // 11. Expansion corridor quality (weighted by strategy!)
  const exp = computeCorridorQuality(board, settlementVertices, occupiedVertices);
  score +=
    (exp.best * 0.25 + exp.second * 0.14 + Math.min(5, exp.count) * 0.45) *
    profile.expansionWeight *
    config.setupExpansionWeight;

  // 12. Round 2 starting hand synergy & race tempo
  if (round2VertexId && r2Info) {
    if (hasTurn1RoadHand) {
      score += 2.2 + (exp.contestedBest ? 1.4 : 0) + (profile.archetype === 'road_expansion' ? 0.9 : 0);
    }
    if (hasTurn1DevHand) {
      score += 1.9 + (profile.archetype === 'ows' ? 1.5 : 0);
    }
  }

  // 13. Analytical Opening Tempo (expected rolls to 1st City + 3rd Settlement!)
  if (config.enableOpeningTempo && settlementVertices.length >= 2) {
    // Effective port-assisted rate per 36 rolls
    const rateOf = (r: Resource): number =>
      ports.has(r) ? 2 : ports.has('generic') ? 3 : 4;
    const gRate = pips.grain / 36;
    const oRate = pips.ore / 36;
    const lRate = pips.lumber / 36;
    const bRate = pips.brick / 36;
    const wRate = pips.wool / 36;

    // Effective City production rate (including harbor conversions of non-city cards)
    const wildForCity = lRate / rateOf('lumber') + bRate / rateOf('brick') + wRate / rateOf('wool');
    const xG = Math.max(0, Math.min(wildForCity, (2 * oRate + 2 * wildForCity - 3 * gRate) / 5));
    const cityPerRoll = Math.min((gRate + xG) / 2, (oRate + (wildForCity - xG)) / 3);

    // Effective Settlement production rate (L+B+W+G)
    const minSet = Math.min(lRate, bRate, wRate, gRate);
    const wildForSet = oRate / rateOf('ore');
    const setPerRoll = minSet + wildForSet * 0.22;

    // Reward fast snowballing openings (high City cadence + solid Settlement cadence)
    score += Math.min(0.14, cityPerRoll) * 42.0 + Math.min(0.14, setPerRoll) * 24.0;
  }

  return score;
}

/**
 * Scores a single setup settlement placement using board-adaptive strategy.
 */
export function scoreStrategicSetupVertex(
  state: ClientGameState,
  botId: string,
  vertexId: string,
  isRound2: boolean,
  analysis: BoardSetupAnalysis = analyzeBoardForSetup(state),
  profile?: SetupStrategyProfile,
  occupiedVerts?: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  occupiedEdges?: Map<string, string>,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): number {
  const baseOccupied = occupiedVerts ?? getOccupiedVerticesFromClient(state);
  const nextOccupied = new Map(baseOccupied);
  nextOccupied.set(vertexId, { playerId: botId, kind: 'settlement' });

  const existing = state.players[botId]?.pieces.settlements ?? [];
  const vertices = isRound2 ? [...existing, vertexId] : [vertexId];
  const activeProfile = profile ?? selectSetupStrategy(state, botId, analysis, existing);

  let score = scoreStrategicOpeningEmpire(
    state,
    botId,
    vertices,
    nextOccupied,
    analysis,
    activeProfile,
    isRound2 ? vertexId : null,
    occupiedEdges,
    config,
  );

  // Penalize isolated 1-hex coastal spots in Round 1 unless it's a monster matching port for a late pick
  if (!isRound2) {
    const productiveHexCount = (state.board.vertexToHexes[vertexId] ?? []).filter((hId) => {
      const h = state.board.hexes[hId];
      return h && h.terrain !== 'desert' && h.numberToken !== null;
    }).length;
    if (productiveHexCount <= 1) {
      score -= activeProfile.seatRole === 'last' ? 1.8 : 3.8;
    }
  }

  return score;
}

/**
 * Strategic Setup Road Evaluator:
 * Points the initial road toward the best strategy-aligned settlement target or 2:1/3:1 port,
 * avoids dead-ends, and accounts for contested races / Turn-1 road plowing.
 */
export function scoreStrategicSetupRoad(
  state: ClientGameState,
  botId: string,
  edgeId: string,
  mustTouchVertexId: string,
  analysis: BoardSetupAnalysis = analyzeBoardForSetup(state),
  profile?: SetupStrategyProfile,
): number {
  const board = state.board;
  const pair = board.edgeToVertices[edgeId];
  if (!pair) return -1000;
  const outV = pair[0] === mustTouchVertexId ? pair[1] : pair[0];

  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);
  const occupiedEdges = getAllOccupiedEdges(synth);
  const mySetts = state.players[botId]?.pieces.settlements ?? [];
  const activeProfile = profile ?? selectSetupStrategy(state, botId, analysis, mySetts);

  // Current production profile of bot's placed settlements
  const myPips = emptyResourceCounts();
  const ownedPorts = new Set<HarborType>();
  let myTotalPips = 0;
  for (const v of mySetts) {
    const info = getVertexInfo(board, v);
    for (const r of RESOURCES) myPips[r] += info.pipsByResource[r];
    myTotalPips += info.totalPips;
    if (info.harbor) ownedPorts.add(info.harbor);
  }

  // Does the bot have Wood+Brick in hand right now (e.g. from R2 grant) to immediately build Turn-1 road?
  const selfHand = state.self?.id === botId ? state.self.resources : null;
  const canTurn1Road = Boolean(selfHand && selfHand.lumber >= 1 && selfHand.brick >= 1);

  const scoreExpansionTarget = (targetV: string): number => {
    const info = getVertexInfo(board, targetV);
    let val = 0;
    for (const r of RESOURCES) {
      const missingBoost = myPips[r] === 0 ? 1.45 : myPips[r] <= 2 ? 1.2 : 0.92;
      val += info.pipsByResource[r] * activeProfile.resourceWeights[r] * missingBoost;
    }
    val += info.distinctResources.size * 1.0;

    // Strategy-aligned port target bonus!
    if (info.harbor && !ownedPorts.has(info.harbor)) {
      if (info.harbor === 'generic') {
        val += 2.6 + Math.min(5.0, (myTotalPips + info.totalPips) * 0.22);
      } else {
        const combPips = myPips[info.harbor] + info.pipsByResource[info.harbor];
        let pVal = 1.6 + combPips * 0.95;
        if (activeProfile.targetPortResource === info.harbor) pVal *= 1.5;
        val += pVal;
      }
    }

    // Check race / contestation at targetV
    const oppRoadAdjacent = (board.vertexToEdges[targetV] ?? []).some((e) => {
      const o = occupiedEdges.get(e);
      return o !== undefined && o !== botId;
    });
    const oppSettTwoHops = getTwoHopVertices(board, targetV).some((nv) => {
      const o = occupiedVerts.get(nv);
      return o !== undefined && o.playerId !== botId;
    });

    if (oppRoadAdjacent) {
      // Opponent already pointed a road straight here -> only race if we have Turn-1 road!
      val *= canTurn1Road ? 0.95 : 0.45;
    } else if (oppSettTwoHops) {
      // Contested 2-hop race: Turn-1 road gives us a huge plow advantage!
      val *= canTurn1Road ? 1.15 : 0.78;
    }

    return val;
  };

  // BFS outward from outV up to depth 3 (depth 1 = 1 more road to build -> immediate settlement spot!)
  const dist = new Map<string, number>();
  const occOut = occupiedVerts.get(outV);
  if (occOut && occOut.playerId !== botId) return -500;

  dist.set(outV, 0);
  const queue: Array<{ v: string; d: number }> = [{ v: outV, d: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.d >= 3) continue;
    for (const eId of board.vertexToEdges[cur.v] ?? []) {
      if (eId === edgeId) continue;
      const eOwner = occupiedEdges.get(eId);
      if (eOwner && eOwner !== botId) continue;
      const [v1, v2] = board.edgeToVertices[eId];
      const nextV = v1 === cur.v ? v2 : v1;
      if (nextV === mustTouchVertexId) continue;
      const nextOcc = occupiedVerts.get(nextV);
      if (nextOcc && nextOcc.playerId !== botId) continue;

      const nextD = cur.d + 1;
      const prevD = dist.get(nextV);
      if (prevD === undefined || nextD < prevD) {
        dist.set(nextV, nextD);
        queue.push({ v: nextV, d: nextD });
      }
    }
  }

  let bestTarget = 0;
  let secondTarget = 0;
  let reachableOpenCount = 0;

  for (const [vId, d] of dist.entries()) {
    if (d === 0) continue; // outV is adjacent to mustTouchVertexId, violates distance rule
    if (!isDistanceRuleSatisfied(board, occupiedVerts, vId)) continue;
    reachableOpenCount++;
    const tVal = scoreExpansionTarget(vId);
    const decay = d === 1 ? 1.0 : d === 2 ? 0.52 : 0.22;
    const weighted = tVal * decay;
    if (weighted > bestTarget) {
      secondTarget = bestTarget;
      bestTarget = weighted;
    } else if (weighted > secondTarget) {
      secondTarget = weighted;
    }
  }

  // Open onward edges at outV (avoid dead-end coastal traps!)
  const onwardEdges = (board.vertexToEdges[outV] ?? []).filter(
    (e) => e !== edgeId && !occupiedEdges.has(e),
  ).length;
  const deadEndPenalty = reachableOpenCount === 0 ? -12.0 : onwardEdges <= 1 ? -1.4 : 0;

  // Connectivity bonus: pointing two settlements toward each other helps Longest Road later
  let towardOwnOtherSett = 0;
  if (mySetts.length >= 2 && activeProfile.archetype === 'road_expansion') {
    const otherSett = mySetts.find((v) => v !== mustTouchVertexId);
    if (otherSett && dist.has(otherSett)) {
      towardOwnOtherSett = 2.4;
    }
  }

  return (
    bestTarget +
    secondTarget * 0.32 +
    onwardEdges * 0.95 +
    towardOwnOtherSett +
    deadEndPenalty
  );
}

export function pickStrategicSetupRoad(
  state: ClientGameState,
  botId: string,
  mustTouchVertexId: string,
): string | null {
  const synth = clientStateToRuleState(state);
  const legal = getLegalRoadEdges(synth, botId, mustTouchVertexId);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0];

  const analysis = analyzeBoardForSetup(state);
  const profile = selectSetupStrategy(state, botId, analysis);

  let bestEdge = legal[0];
  let bestScore = -1e9;
  for (const eId of legal) {
    const s = scoreStrategicSetupRoad(state, botId, eId, mustTouchVertexId, analysis, profile);
    if (s > bestScore) {
      bestScore = s;
      bestEdge = eId;
    }
  }
  return bestEdge;
}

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
  };
}

/**
 * Builds a diverse candidate shortlist for Round 1 search so specialized strategy anchors
 * (e.g., 2:1 port vertices, OWS hubs, scarce bottleneck hexes) aren't pruned before lookahead!
 */
function buildRound1Shortlist(
  state: ClientGameState,
  botId: string,
  legal: readonly string[],
  analysis: BoardSetupAnalysis,
  profile: SetupStrategyProfile,
  limit: number,
): string[] {
  const seen = new Set<string>();
  const shortlist: string[] = [];

  const addTop = (scored: Array<{ v: string; s: number }>, count: number) => {
    scored.sort((a, b) => b.s - a.s);
    let added = 0;
    for (const item of scored) {
      if (added >= count) break;
      if (seen.has(item.v)) continue;
      seen.add(item.v);
      shortlist.push(item.v);
      added++;
    }
  };

  // 1. Top vertices under the bot's primary selected strategy
  addTop(
    legal.map((v) => ({
      v,
      s: scoreStrategicSetupVertex(state, botId, v, false, analysis, profile),
    })),
    Math.max(6, limit - 4),
  );

  // 2. Top vertices under balanced (guarantees we never miss pure pip monsters)
  if (profile.archetype !== 'balanced') {
    const balProf = buildStrategyProfile('balanced', profile.seatRole);
    addTop(
      legal.map((v) => ({
        v,
        s: scoreStrategicSetupVertex(state, botId, v, false, analysis, balProf),
      })),
      2,
    );
  }

  // 3. Top matching 2:1 port / cluster anchors when a strong port cluster exists
  const topCluster = analysis.portClusters[0];
  if (topCluster && topCluster.strength >= 11.5) {
    const portProf = buildStrategyProfile('port_specialist', profile.seatRole, topCluster.resource);
    addTop(
      legal.map((v) => ({
        v,
        s: scoreStrategicSetupVertex(state, botId, v, false, analysis, portProf),
      })),
      2,
    );
  }

  // 4. For last pick (back-to-back exact pair search), guarantee legal 2:1 port vertices
  //    of the top 2 port clusters are included so (inland monster, 2:1 port) pairs are always tested!
  if (profile.seatRole === 'last') {
    const legalSet = new Set(legal);
    for (const pc of analysis.portClusters.slice(0, 2)) {
      const openPortVerts = pc.portVertices
        .filter((pv) => legalSet.has(pv))
        .sort((a, b) => getVertexInfo(state.board, b).totalPips - getVertexInfo(state.board, a).totalPips);
      if (openPortVerts[0] && !seen.has(openPortVerts[0])) {
        seen.add(openPortVerts[0]);
        shortlist.push(openPortVerts[0]);
      }
    }
  }

  return shortlist.slice(0, limit);
}

/**
 * Fast, 100%-deterministic 28-round Board-Economy Monte Carlo Rollout for Setup openings!
 * Simulates real dice rolls, robber 7-discards, harbor conversions, Cities, Settlements,
 * and Dev Cards for ALL players on this exact board so Setup captures true compounding
 * economy, dice-number correlation, port snowballs, and 7-roll burst risk!
 */
function simulateOpeningEconomyRollout(
  board: BoardData,
  turnOrder: readonly string[],
  botId: string,
  playerSetts: Record<string, string[]>,
  r2VertexByPlayer: Record<string, string | null>,
  numRollouts = 24,
  rounds = 26,
): number {
  const n = turnOrder.length;
  const botIdx = turnOrder.indexOf(botId);
  if (botIdx === -1) return 0;

  // Precompute per-vertex hex yields (number, resourceIndex 0..4) & harbor
  const resIdx = (r: Resource): number =>
    r === 'lumber' ? 0 : r === 'brick' ? 1 : r === 'wool' ? 2 : r === 'grain' ? 3 : 4;

  // Collect starting yields & harbors for each player
  interface FastPlayer {
    // yields[roll 2..12][res 0..4]
    yields: Int8Array; // 13 * 5
    rates: Int8Array; // 5 (2, 3, or 4)
    hand: Int16Array; // 5
    setts: number;
    cities: number;
    vp: number;
    devs: number;
    bestVertPips: number[];
    totalPips: number;
    openExpansionBonus: number;
  }

  const occupied = new Set<string>();
  for (const pid of turnOrder) {
    for (const v of playerSetts[pid] ?? []) occupied.add(v);
  }

  const basePlayers: FastPlayer[] = turnOrder.map((pid) => {
    const yields = new Int8Array(13 * 5);
    const rates = new Int8Array([4, 4, 4, 4, 4]);
    const hand = new Int16Array(5);
    const setts = playerSetts[pid] ?? [];
    const bestVertPips: number[] = [];
    let totalPips = 0;

    for (const v of setts) {
      const h = getVertexHarbor(board, v);
      if (h === 'generic') {
        for (let r = 0; r < 5; r++) if (rates[r] > 3) rates[r] = 3;
      } else if (h) {
        rates[resIdx(h)] = 2;
      }
      let vPips = 0;
      for (const hId of board.vertexToHexes[v] ?? []) {
        const hex = board.hexes[hId];
        if (!hex || !hex.numberToken) continue;
        const r = TERRAIN_TO_RESOURCE[hex.terrain];
        if (!r) continue;
        const ri = resIdx(r);
        yields[hex.numberToken * 5 + ri] += 1;
        const p = PIPS_BY_NUMBER[hex.numberToken] ?? 0;
        vPips += p;
        totalPips += p;
      }
      bestVertPips.push(vPips);
    }
    bestVertPips.sort((a, b) => b - a);

    // Round 2 starting hand
    const r2v = r2VertexByPlayer[pid];
    if (r2v) {
      for (const hId of board.vertexToHexes[r2v] ?? []) {
        const hex = board.hexes[hId];
        if (!hex) continue;
        const r = TERRAIN_TO_RESOURCE[hex.terrain];
        if (r) hand[resIdx(r)] += 1;
      }
    }

    // Best open 2-hop expansion pip quality (used when player builds 3rd/4th settlement)
    let bestExpPips = 7;
    let bestExpPort: HarborType | null = null;
    for (const v of setts) {
      for (const v2 of getTwoHopVertices(board, v)) {
        if (occupied.has(v2)) continue;
        let blocked = false;
        for (const adj of board.vertexToVertices[v2] ?? []) {
          if (occupied.has(adj)) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        const info = getVertexInfo(board, v2);
        const eff = info.totalPips + (info.harbor ? 2.5 : 0);
        if (eff > bestExpPips) {
          bestExpPips = eff;
          bestExpPort = info.harbor;
        }
      }
    }
    if (bestExpPort === 'generic') {
      bestExpPips += 1.5;
    }

    return {
      yields,
      rates,
      hand,
      setts: setts.length,
      cities: 0,
      vp: setts.length,
      devs: 0,
      bestVertPips,
      totalPips,
      openExpansionBonus: bestExpPips,
    };
  });

  // Deterministic seed tied strictly to board topology + placement (pure!)
  const seedKey =
    `rollout-${botId}-${(playerSetts[botId] ?? []).join(',')}-` +
    board.hexOrder.slice(0, 6).map((h) => board.hexes[h].numberToken ?? 0).join('');
  const rng = createRng(seedKey);

  let totalScore = 0;

  for (let sim = 0; sim < numRollouts; sim++) {
    const ps = basePlayers.map((bp) => ({
      yields: new Int8Array(bp.yields),
      rates: new Int8Array(bp.rates),
      hand: new Int16Array(bp.hand),
      setts: bp.setts,
      cities: bp.cities,
      vp: bp.vp,
      devs: bp.devs,
      totalPips: bp.totalPips,
      openExpansionBonus: bp.openExpansionBonus,
      upgraded: 0,
    }));

    let robbedIdx = -1;
    let robbedNum = 0;
    let winner = -1;

    for (let rd = 0; rd < rounds && winner === -1; rd++) {
      for (let turn = 0; turn < n && winner === -1; turn++) {
        const d1 = Math.floor(rng() * 6) + 1;
        const d2 = Math.floor(rng() * 6) + 1;
        const roll = d1 + d2;

        if (roll === 7) {
          // 7-roll discard half for hands > 7
          for (let i = 0; i < n; i++) {
            const h = ps[i].hand;
            let sz = h[0] + h[1] + h[2] + h[3] + h[4];
            if (sz > 7) {
              let drop = Math.floor(sz / 2);
              while (drop > 0) {
                // Drop most abundant surplus (prefer keeping Ore[4] & Grain[3])
                let bestR = 0;
                let bestVal = -999;
                for (let r = 0; r < 5; r++) {
                  if (h[r] <= 0) continue;
                  const v = h[r] * 2 - (r >= 3 ? 1.5 : 0);
                  if (v > bestVal) {
                    bestVal = v;
                    bestR = r;
                  }
                }
                h[bestR]--;
                drop--;
              }
            }
          }
          // Move robber onto highest-VP / highest-pip opponent's best number
          let target = -1;
          let targetScore = -1;
          for (let i = 0; i < n; i++) {
            if (i === turn) continue;
            const ts = ps[i].vp * 5 + ps[i].totalPips * 0.4;
            if (ts > targetScore) {
              targetScore = ts;
              target = i;
            }
          }
          robbedIdx = target;
          robbedNum = target >= 0 && ps[target].yields[6 * 5 + 4] + ps[target].yields[6 * 5 + 3] > 0 ? 6 : 8;
          // Random steal 1 card from target if they hold any
          if (target >= 0) {
            const th = ps[target].hand;
            const tSz = th[0] + th[1] + th[2] + th[3] + th[4];
            if (tSz > 0) {
              let pick = Math.floor(rng() * tSz);
              for (let r = 0; r < 5; r++) {
                if (pick < th[r]) {
                  th[r]--;
                  ps[turn].hand[r]++;
                  break;
                }
                pick -= th[r];
              }
            }
          }
        } else {
          // Distribute dice production
          const off = roll * 5;
          for (let i = 0; i < n; i++) {
            const y = ps[i].yields;
            const h = ps[i].hand;
            // Approximate robber blocking 1 card on robbed player's 6/8
            const blockPenalty = i === robbedIdx && roll === robbedNum ? 1 : 0;
            let blocked = blockPenalty;
            for (let r = 4; r >= 0; r--) {
              let gain = y[off + r];
              if (blocked > 0 && gain > 0) {
                gain--;
                blocked--;
              }
              h[r] += gain;
            }
          }
        }

        // Active player greedy GM build step (Harbor trade + City + Settlement + Dev Card)
        const ap = ps[turn];
        const h = ap.hand;
        const rates = ap.rates;

        // 1. Harbor trade toward City (if 1 card away and affordable!)
        const tryHarborFor = (needR: number, keep: readonly number[]): boolean => {
          for (let r = 0; r < 5; r++) {
            if (r === needR) continue;
            const rate = rates[r];
            if (h[r] - keep[r] >= rate) {
              h[r] -= rate;
              h[needR] += 1;
              return true;
            }
          }
          return false;
        };

        // Try up to 2 harbor trades to finish a City
        if (ap.setts > 0 && ap.cities < 4) {
          const missG = Math.max(0, 2 - h[3]);
          const missO = Math.max(0, 3 - h[4]);
          if (missG + missO === 1) {
            tryHarborFor(missG === 1 ? 3 : 4, [0, 0, 0, 2, 3]);
          }
        }

        // Build City!
        while (ap.setts > 0 && ap.cities < 4 && h[3] >= 2 && h[4] >= 3) {
          h[3] -= 2;
          h[4] -= 3;
          ap.setts--;
          ap.cities++;
          ap.vp++;
          // Compound production (~+42% boost on best settlement's yields!)
          const gainPips = basePlayers[turn].bestVertPips[Math.min(ap.upgraded, basePlayers[turn].bestVertPips.length - 1)] ?? 9;
          ap.upgraded++;
          ap.totalPips += gainPips;
          // Amplify highest-pip existing yield entries to approximate doubling best vertex
          let adds = Math.min(3, Math.max(2, Math.round(gainPips / 3.5)));
          for (const num of [6, 8, 5, 9, 4, 10]) {
            if (adds <= 0) break;
            for (let r = 4; r >= 0 && adds > 0; r--) {
              if (ap.yields[num * 5 + r] > 0) {
                ap.yields[num * 5 + r] += 1;
                adds--;
              }
            }
          }
        }

        // Try harbor trade for Settlement (needs 1L,1B,1W,1G + approximate 2 roads amortized via 1 extra L/B)
        if (ap.setts < 5) {
          const needSet = [1, 1, 1, 1, 0];
          const missIdx: number[] = [];
          for (let r = 0; r < 4; r++) if (h[r] < 1) missIdx.push(r);
          if (missIdx.length === 1) {
            tryHarborFor(missIdx[0], needSet);
          }
        }

        // Build Settlement (require 2L+2B+1W+1G for 3rd/4th settlement to reflect road cost!)
        if (ap.setts < 5 && h[0] >= 2 && h[1] >= 2 && h[2] >= 1 && h[3] >= 1) {
          h[0] -= 2;
          h[1] -= 2;
          h[2] -= 1;
          h[3] -= 1;
          ap.setts++;
          ap.vp++;
          ap.totalPips += Math.max(6, ap.openExpansionBonus * 0.85);
          // Add modest new production onto weakest resource
          let minR = 3;
          let minSum = 99;
          for (let r = 0; r < 5; r++) {
            let s = 0;
            for (let d = 2; d <= 12; d++) s += ap.yields[d * 5 + r];
            if (s < minSum) {
              minSum = s;
              minR = r;
            }
          }
          ap.yields[5 * 5 + minR] += 1;
          ap.yields[9 * 5 + ((minR + 1) % 5)] += 1;
          // Chance of unlocking 3:1 port on 3rd settlement
          if (ap.setts + ap.cities === 3) {
            for (let r = 0; r < 5; r++) if (rates[r] > 3) rates[r] = 3;
          }
        }

        // Buy Dev Card with surplus O+G+W (or when >6 cards)
        while (h[2] >= 1 && h[3] >= 1 && h[4] >= 1 && (h[0] + h[1] + h[2] + h[3] + h[4] >= 6 || ap.cities >= 1)) {
          h[2]--;
          h[3]--;
          h[4]--;
          ap.devs++;
          // Expected ~0.2 VP direct + Knight/Largest Army value
          if (ap.devs === 4) ap.vp += 2; // approximates Largest Army
          else if (ap.devs % 5 === 0) ap.vp += 1; // approximates VP card
        }

        // Trim >7 hand via best harbor rate
        let sz = h[0] + h[1] + h[2] + h[3] + h[4];
        if (sz > 7) {
          for (let r = 0; r < 5 && sz > 7; r++) {
            if (h[r] >= rates[r]) {
              const targetR = h[4] < 3 ? 4 : 3;
              if (targetR !== r) {
                h[r] -= rates[r];
                h[targetR] += 1;
                sz = h[0] + h[1] + h[2] + h[3] + h[4];
              }
            }
          }
        }

        if (ap.vp >= 10) {
          winner = turn;
        }
      }
    }

    const myVP = ps[botIdx].vp;
    let bestOppVP = 0;
    for (let i = 0; i < n; i++) {
      if (i !== botIdx && ps[i].vp > bestOppVP) bestOppVP = ps[i].vp;
    }
    const winBonus = winner === botIdx ? 6.0 : myVP > bestOppVP ? 2.5 : myVP === bestOppVP ? 0.5 : 0;
    totalScore += (myVP - bestOppVP * 0.55) * 2.2 + ps[botIdx].totalPips * 0.08 + winBonus;
  }

  return totalScore / numRollouts;
}

/**
 * Seat-aware, board-adaptive Setup Settlement Search:
 * - Last seat (Round 1): EXACT joint (v1, v2) back-to-back combo search across both R1/R2 orderings!
 * - Non-last seat (Round 1): Board-aware snake-draft minimax lookahead + counter-opening denial!
 * - Round 2: Joint settlement + strategic road + starting-hand tempo optimization!
 */
export function searchStrategicSetupSettlement(
  state: ClientGameState,
  botId: string,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): string | null {
  const synth = clientStateToRuleState(state);
  const legal = getLegalSettlementVertices(synth, botId, true);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0];

  const analysis = analyzeBoardForSetup(state);
  const profile = selectSetupStrategy(state, botId, analysis);
  const isRound2 = state.setup?.round === 2;

  // --- ROUND 2: Joint settlement + strategic setup road optimization ---
  if (isRound2) {
    let bestV = legal[0];
    let bestScore = -1e9;
    const existing = state.players[botId]?.pieces.settlements ?? [];
    const altProfiles: SetupStrategyProfile[] = [profile];
    // Also evaluate port-specialist if an open 2:1 port pairs cleanly with R1
    for (const pc of analysis.portClusters.slice(0, 2)) {
      if (profile.archetype !== 'port_specialist' || profile.targetPortResource !== pc.resource) {
        altProfiles.push(buildStrategyProfile('port_specialist', profile.seatRole, pc.resource));
      }
    }

    for (const v of legal) {
      let s = scoreStrategicSetupVertex(state, botId, v, true, analysis, profile, undefined, undefined, config);
      // Allow opportunistic pivot in R2 if a killer 2:1 port combo completes cleanly
      const vHarbor = getVertexHarbor(state.board, v);
      if (vHarbor && vHarbor !== 'generic') {
        const portProf = altProfiles.find((p) => p.targetPortResource === vHarbor);
        if (portProf) {
          const ps =
            scoreStrategicSetupVertex(state, botId, v, true, analysis, portProf, undefined, undefined, config) - 0.8;
          if (ps > s) s = ps;
        }
      }

      // Evaluate best outward road from this R2 settlement
      const simWithV = cloneClientPiecesOnly(state);
      simWithV.players[botId].pieces.settlements.push(v);
      const adjEdges = state.board.vertexToEdges[v] ?? [];
      let bestRoadScore = -1e9;
      for (const eId of adjEdges) {
        const rs = scoreStrategicSetupRoad(simWithV, botId, eId, v, analysis, profile);
        if (rs > bestRoadScore) bestRoadScore = rs;
      }
      if (bestRoadScore > -500) {
        s += bestRoadScore * 0.24;
      }

      // Tiny bonus for R1+R2 distance balance when playing road_expansion
      if (profile.archetype === 'road_expansion' && existing.length === 1) {
        if (getTwoHopVertices(state.board, existing[0]).includes(v)) {
          s += 0.6;
        }
      }

      if (s > bestScore) {
        bestScore = s;
        bestV = v;
      }
    }

    // With Setup Economy Rollout: run deterministic 26-round economy simulations across top 5 R2 candidates!
    if (config.enableSetupRollout && legal.length >= 2) {
      const rankedR2 = legal
        .map((v) => ({
          v,
          s: scoreStrategicSetupVertex(state, botId, v, true, analysis, profile, undefined, undefined, config),
        }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 5);
      // Include heuristic bestV in case road bonus put it #1
      if (!rankedR2.some((x) => x.v === bestV)) {
        rankedR2.push({ v: bestV, s: bestScore });
      }
      const basePlayerSetts: Record<string, string[]> = {};
      const baseR2: Record<string, string | null> = {};
      for (const pid of state.turnOrder) {
        const sArr = state.players[pid]?.pieces.settlements ?? [];
        basePlayerSetts[pid] = [...sArr];
        baseR2[pid] = sArr[1] ?? sArr[0] ?? null;
      }
      let bestRollV = bestV;
      let bestRollTotal = -1e9;
      for (const cand of rankedR2) {
        const pSetts = { ...basePlayerSetts, [botId]: [...existing, cand.v] };
        const pR2 = { ...baseR2, [botId]: cand.v };
        const rollScore = simulateOpeningEconomyRollout(
          state.board,
          state.turnOrder,
          botId,
          pSetts,
          pR2,
          20,
          26,
        );
        const blended = cand.s + rollScore * 1.15;
        if (blended > bestRollTotal) {
          bestRollTotal = blended;
          bestRollV = cand.v;
        }
      }
      return bestRollV;
    }

    return bestV;
  }

  // --- ROUND 1, LAST PICK: Exact Joint (v1, v2) Back-to-Back Combo Search! ---
  const myIdx = state.turnOrder.indexOf(botId);
  const n = state.turnOrder.length;
  const isLastPick = myIdx === n - 1 && n > 1;

  const baseOccEdges = getOccupiedEdgesFromClient(state);

  if (isLastPick) {
    const baseOcc = getOccupiedVerticesFromClient(state);
    const shortlistLimit = config.enableOpeningTempo ? 22 : 18;
    const shortlist = buildRound1Shortlist(state, botId, legal, analysis, profile, shortlistLimit);

    // Evaluate candidate strategies that make sense on this board for a 2-pick combo
    const comboProfiles: SetupStrategyProfile[] = [profile];
    for (const arch of ['ows', 'road_expansion', 'balanced'] as const) {
      if (arch !== profile.archetype && analysis.archetypeAffinities[arch] >= analysis.archetypeAffinities[profile.archetype] - 3.5) {
        comboProfiles.push(buildStrategyProfile(arch, 'last'));
      }
    }
    for (const pc of analysis.portClusters.slice(0, 2)) {
      if (pc.strength >= 11.0) {
        comboProfiles.push(buildStrategyProfile('port_specialist', 'last', pc.resource));
      }
    }

    let bestFirstVertex = shortlist[0];
    let bestPairScore = -1e9;

    const topPairs: Array<{ r1: string; r2: string; score: number }> = [];

    for (let i = 0; i < shortlist.length; i++) {
      const a = shortlist[i];
      const adjA = new Set(state.board.vertexToVertices[a] ?? []);
      for (let j = i + 1; j < shortlist.length; j++) {
        const b = shortlist[j];
        if (adjA.has(b)) continue; // violates distance rule

        const occAfter = new Map(baseOcc);
        occAfter.set(a, { playerId: botId, kind: 'settlement' });
        occAfter.set(b, { playerId: botId, kind: 'settlement' });

        // Test BOTH orderings: (R1=a, R2=b) vs (R1=b, R2=a) so R2 grants the superior starting hand!
        for (const [r1, r2] of [
          [a, b],
          [b, a],
        ] as const) {
          let bestProfileScore = -1e9;
          for (const cp of comboProfiles) {
            // Slight bias toward strategies favored by the board
            const archBias = (analysis.archetypeAffinities[cp.archetype] - analysis.archetypeAffinities[profile.archetype]) * 0.18;
            const val =
              scoreStrategicOpeningEmpire(
                state,
                botId,
                [r1, r2],
                occAfter,
                analysis,
                cp,
                r2,
                baseOccEdges,
                config,
              ) + archBias;
            if (val > bestProfileScore) bestProfileScore = val;
          }

          if (bestProfileScore > bestPairScore) {
            bestPairScore = bestProfileScore;
            bestFirstVertex = r1;
          }
          if (config.enableSetupRollout) {
            topPairs.push({ r1, r2, score: bestProfileScore });
          }
        }
      }
    }

    if (config.enableSetupRollout && topPairs.length >= 2) {
      topPairs.sort((a, b) => b.score - a.score);
      const basePlayerSetts: Record<string, string[]> = {};
      const baseR2: Record<string, string | null> = {};
      for (const pid of state.turnOrder) {
        const sArr = state.players[pid]?.pieces.settlements ?? [];
        basePlayerSetts[pid] = [...sArr];
        baseR2[pid] = sArr[0] ?? null;
      }
      let bestRollR1 = bestFirstVertex;
      let bestBlended = -1e9;
      for (const tp of topPairs.slice(0, 6)) {
        const pSetts = { ...basePlayerSetts, [botId]: [tp.r1, tp.r2] };
        const pR2 = { ...baseR2, [botId]: tp.r2 };
        const rollScore = simulateOpeningEconomyRollout(
          state.board,
          state.turnOrder,
          botId,
          pSetts,
          pR2,
          20,
          26,
        );
        const blended = tp.score + rollScore * 1.15;
        if (blended > bestBlended) {
          bestBlended = blended;
          bestRollR1 = tp.r1;
        }
      }
      return bestRollR1;
    }

    return bestFirstVertex;
  }

  // --- ROUND 1, NON-LAST PICK: Board-Aware Snake-Draft Lookahead ---
  const shortlist = buildRound1Shortlist(state, botId, legal, analysis, profile, 10);

  const interveningPicks: Array<{ playerId: string; isRound2: boolean }> = [];
  if (myIdx !== -1 && n > 1) {
    for (let i = myIdx + 1; i < n; i++) {
      interveningPicks.push({ playerId: state.turnOrder[i], isRound2: false });
    }
    for (let i = n - 1; i > myIdx; i--) {
      interveningPicks.push({ playerId: state.turnOrder[i], isRound2: true });
    }
  }

  // Seat-dependent lookahead weights:
  // Pick #1 must lock the single best R1 spot (don't let noisy 6-player R2 projections override 2+ R1 pips!)
  const r1Weight = profile.seatRole === 'first' ? 1.15 : profile.seatRole === 'early' ? 1.05 : 0.92;
  const r2Weight = profile.seatRole === 'first' ? 0.26 : profile.seatRole === 'late' ? 0.65 : 0.42;
  const denyWeight = profile.seatRole === 'first' ? 0.14 : 0.12;

  let bestV1 = shortlist[0];
  let bestCombined = -1e9;
  const rootOccVerts = getOccupiedVerticesFromClient(state);

  for (const candV of shortlist) {
    const r1Base = scoreStrategicSetupVertex(
      state,
      botId,
      candV,
      false,
      analysis,
      profile,
      rootOccVerts,
      baseOccEdges,
      config,
    );
    const simState = cloneClientPiecesOnly(state);
    simState.players[botId].pieces.settlements.push(candV);
    const simOcc = new Map(rootOccVerts);
    simOcc.set(candV, { playerId: botId, kind: 'settlement' });

    // Simulate intervening opponents picking with board-aware strategy
    for (const pick of interveningPicks) {
      const oppLegal = getLegalSetupVerticesFast(state.board, simOcc);
      if (oppLegal.length === 0) break;

      const oppProfile = selectSetupStrategy(simState, pick.playerId, analysis);
      let oppBestV = oppLegal[0];
      let oppBestS = -1e9;
      for (const ov of oppLegal) {
        const os = scoreStrategicSetupVertex(simState, pick.playerId, ov, pick.isRound2, analysis, oppProfile, simOcc, baseOccEdges);
        if (os > oppBestS) {
          oppBestS = os;
          oppBestV = ov;
        }
      }
      simState.players[pick.playerId].pieces.settlements.push(oppBestV);
      simOcc.set(oppBestV, { playerId: pick.playerId, kind: 'settlement' });
    }

    // Evaluate our best surviving Round 2 pick paired with candV
    const myR2Legal = getLegalSetupVerticesFast(state.board, simOcc);
    const myR2Profile = selectSetupStrategy(simState, botId, analysis);
    let bestR2Score = 0;
    let bestR2Vertex: string | null = null;
    for (const v2 of myR2Legal) {
      const s2 = scoreStrategicSetupVertex(
        simState,
        botId,
        v2,
        true,
        analysis,
        myR2Profile,
        simOcc,
        baseOccEdges,
        config,
      );
      if (s2 > bestR2Score) {
        bestR2Score = s2;
        bestR2Vertex = v2;
      }
    }

    // Counter-opening denial: measure strongest rival's projected opening
    const occAfter = new Map(simOcc);
    if (bestR2Vertex) occAfter.set(bestR2Vertex, { playerId: botId, kind: 'settlement' });
    let maxOppEmpire = 0;
    for (const oId of state.turnOrder) {
      if (oId === botId) continue;
      const oSetts = simState.players[oId]?.pieces.settlements ?? [];
      if (oSetts.length === 0) continue;
      const oProf = selectSetupStrategy(simState, oId, analysis);
      const oScore = scoreStrategicOpeningEmpire(
        simState,
        oId,
        oSetts,
        occAfter,
        analysis,
        oProf,
        oSetts[1] ?? null,
        baseOccEdges,
      );
      if (oScore > maxOppEmpire) maxOppEmpire = oScore;
    }

    const combined = r1Base * r1Weight + bestR2Score * r2Weight - maxOppEmpire * denyWeight;
    if (combined > bestCombined) {
      bestCombined = combined;
      bestV1 = candV;
    }
  }

  return bestV1;
}
