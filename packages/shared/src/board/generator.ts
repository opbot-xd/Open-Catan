import { createRng, randInt, shuffle, type Rng } from '../rng.js';
import type { BoardData, BoardSize, Harbor, HarborType, HexTile, Resource, Terrain } from '../types.js';
import {
  getBoardConfig,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
  type BoardConfig,
} from './config.js';
import {
  buildEmptyHexMap,
  computeOutwardNormal,
  getBaseTopology,
  type BaseBoardTopology,
} from './geometry.js';

export interface GenerateBoardOptions {
  balanced?: boolean;
  maxIterations?: number;
  size?: BoardSize;
}

export interface BoardFairnessMetrics {
  penalty: number;
  maxVertexPips: number;
  minThreeHexVertexPips: number;
  resourcePipStdDev: number;
  adjacentSameNumberCount: number;
  maxSameTerrainCluster: number;
  clumpedTwosTwelves: number;
}

function isRed(token: number | null): boolean {
  return token === 6 || token === 8;
}

export function checkHardConstraints(
  topo: BaseBoardTopology,
  hexes: Record<string, HexTile>,
): boolean {
  for (const hId of topo.hexOrder) {
    const h = hexes[hId];
    if (h.terrain === 'desert' && h.numberToken !== null) return false;
    if (h.terrain !== 'desert' && h.numberToken === null) return false;
    for (const nId of topo.hexToNeighbors[hId]) {
      const n = hexes[nId];
      if (h.terrain === 'desert' && n.terrain === 'desert') return false;
      if (isRed(h.numberToken) && isRed(n.numberToken)) return false;
    }
  }
  return true;
}

export function evaluateBoardFairness(
  topo: BaseBoardTopology,
  hexes: Record<string, HexTile>,
): BoardFairnessMetrics {
  let adjacentSameNumberCount = 0;
  let clumpedTwosTwelves = 0;

  // 1. Adjacent same number & clumped 2s/12s
  for (const hId of topo.hexOrder) {
    const h = hexes[hId];
    if (h.numberToken === null) continue;
    for (const nId of topo.hexToNeighbors[hId]) {
      if (nId <= hId) continue;
      const n = hexes[nId];
      if (n.numberToken === null) continue;
      if (h.numberToken === n.numberToken) {
        adjacentSameNumberCount++;
      }
      if (
        (h.numberToken === 2 || h.numberToken === 12) &&
        (n.numberToken === 2 || n.numberToken === 12)
      ) {
        clumpedTwosTwelves++;
      }
    }
  }

  // 2. Terrain clusters > 2
  const visited = new Set<string>();
  let maxSameTerrainCluster = 1;
  let clusterPenalty = 0;
  for (const hId of topo.hexOrder) {
    if (visited.has(hId)) continue;
    const terrain = hexes[hId].terrain;
    let size = 0;
    const stack = [hId];
    visited.add(hId);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      size++;
      for (const nId of topo.hexToNeighbors[cur]) {
        if (!visited.has(nId) && hexes[nId].terrain === terrain) {
          visited.add(nId);
          stack.push(nId);
        }
      }
    }
    if (size > maxSameTerrainCluster) maxSameTerrainCluster = size;
    if (size > 2) {
      clusterPenalty += (size - 2) * 18;
    }
  }

  // 3. Variance in total pip count across the 5 resources
  const resourcePips: Record<Resource, number> = {
    lumber: 0,
    brick: 0,
    wool: 0,
    grain: 0,
    ore: 0,
  };
  for (const hId of topo.hexOrder) {
    const h = hexes[hId];
    const res = TERRAIN_TO_RESOURCE[h.terrain];
    if (res && h.numberToken !== null) {
      resourcePips[res] += PIPS_BY_NUMBER[h.numberToken] ?? 0;
    }
  }
  const pipVals = RESOURCES.map((r) => resourcePips[r]);
  const meanPips = pipVals.reduce((a, b) => a + b, 0) / pipVals.length;
  const variance =
    pipVals.reduce((acc, v) => acc + (v - meanPips) * (v - meanPips), 0) /
    pipVals.length;
  const resourcePipStdDev = Math.sqrt(variance);

  // 4. Vertices with >= 14 pips or 3-hex intersections <= 3 pips
  let maxVertexPips = 0;
  let minThreeHexVertexPips = 99;
  let extremeVertexPenalty = 0;
  let lowSpots = 0;

  for (const vId of topo.vertexOrder) {
    const adjHexIds = topo.vertexToHexes[vId];
    let pips = 0;
    for (const hId of adjHexIds) {
      const tok = hexes[hId].numberToken;
      if (tok !== null) pips += PIPS_BY_NUMBER[tok] ?? 0;
    }
    if (pips > maxVertexPips) maxVertexPips = pips;
    if (adjHexIds.length === 3) {
      if (pips < minThreeHexVertexPips) minThreeHexVertexPips = pips;
      if (pips <= 3) {
        lowSpots++;
        if (lowSpots > 1) {
          extremeVertexPenalty += 12;
        }
      }
    }
    if (pips >= 14) {
      extremeVertexPenalty += (pips - 13) * 20;
    }
  }

  const penalty =
    adjacentSameNumberCount * 22 +
    clusterPenalty +
    variance * 1.4 +
    clumpedTwosTwelves * 16 +
    extremeVertexPenalty;

  return {
    penalty,
    maxVertexPips,
    minThreeHexVertexPips,
    resourcePipStdDev,
    adjacentSameNumberCount,
    maxSameTerrainCluster,
    clumpedTwosTwelves,
  };
}

function assignRandomLayout(
  topo: BaseBoardTopology,
  boardConfig: BoardConfig,
  rng: Rng,
): Record<string, HexTile> {
  const hexes = buildEmptyHexMap(topo);
  for (let attempt = 0; attempt < 500; attempt++) {
    const terrains = shuffle(boardConfig.terrainBag, rng);
    const tokens = shuffle(boardConfig.numberTokens, rng);

    let tokIdx = 0;
    for (let i = 0; i < topo.hexOrder.length; i++) {
      const hId = topo.hexOrder[i];
      const terrain: Terrain = terrains[i];
      hexes[hId].terrain = terrain;
      hexes[hId].numberToken = terrain === 'desert' ? null : tokens[tokIdx++];
    }

    if (checkHardConstraints(topo, hexes)) {
      return hexes;
    }
  }
  throw new Error('Failed to satisfy hard board constraints within 500 shuffles');
}

function cloneHexes(hexes: Record<string, HexTile>): Record<string, HexTile> {
  const out: Record<string, HexTile> = {};
  for (const id of Object.keys(hexes)) {
    out[id] = { ...hexes[id] };
  }
  return out;
}

function optimizeFairness(
  topo: BaseBoardTopology,
  initial: Record<string, HexTile>,
  rng: Rng,
  maxIterations: number,
): Record<string, HexTile> {
  let current = cloneHexes(initial);
  let best = cloneHexes(initial);
  let currentScore = evaluateBoardFairness(topo, current).penalty;
  let bestScore = currentScore;

  const ACCEPTABLE_THRESHOLD = 14;
  if (bestScore <= ACCEPTABLE_THRESHOLD) return best;

  const allIds = topo.hexOrder;

  for (let iter = 0; iter < maxIterations; iter++) {
    if (bestScore <= ACCEPTABLE_THRESHOLD) break;

    const doTileSwap = iter % 5 === 0;
    if (doTileSwap) {
      const a = allIds[randInt(rng, allIds.length)];
      const b = allIds[randInt(rng, allIds.length)];
      if (a === b) continue;

      const tmpTerrain = current[a].terrain;
      const tmpToken = current[a].numberToken;
      current[a].terrain = current[b].terrain;
      current[a].numberToken = current[b].numberToken;
      current[b].terrain = tmpTerrain;
      current[b].numberToken = tmpToken;

      if (!checkHardConstraints(topo, current)) {
        // Revert
        current[b].terrain = current[a].terrain;
        current[b].numberToken = current[a].numberToken;
        current[a].terrain = tmpTerrain;
        current[a].numberToken = tmpToken;
        continue;
      }

      const nextScore = evaluateBoardFairness(topo, current).penalty;
      const temp = Math.max(0.2, 6 * (1 - iter / maxIterations));
      if (nextScore <= currentScore || rng() < Math.exp((currentScore - nextScore) / temp)) {
        currentScore = nextScore;
        if (nextScore < bestScore) {
          bestScore = nextScore;
          best = cloneHexes(current);
        }
      } else {
        current[b].terrain = current[a].terrain;
        current[b].numberToken = current[a].numberToken;
        current[a].terrain = tmpTerrain;
        current[a].numberToken = tmpToken;
      }
    } else {
      const a = allIds[randInt(rng, allIds.length)];
      const b = allIds[randInt(rng, allIds.length)];
      if (
        a === b ||
        current[a].terrain === 'desert' ||
        current[b].terrain === 'desert' ||
        current[a].numberToken === current[b].numberToken
      ) {
        continue;
      }

      const tmpToken = current[a].numberToken;
      current[a].numberToken = current[b].numberToken;
      current[b].numberToken = tmpToken;

      if (!checkHardConstraints(topo, current)) {
        current[b].numberToken = current[a].numberToken;
        current[a].numberToken = tmpToken;
        continue;
      }

      const nextScore = evaluateBoardFairness(topo, current).penalty;
      const temp = Math.max(0.2, 6 * (1 - iter / maxIterations));
      if (nextScore <= currentScore || rng() < Math.exp((currentScore - nextScore) / temp)) {
        currentScore = nextScore;
        if (nextScore < bestScore) {
          bestScore = nextScore;
          best = cloneHexes(current);
        }
      } else {
        current[b].numberToken = current[a].numberToken;
        current[a].numberToken = tmpToken;
      }
    }
  }

  return best;
}

function generateHarbors(topo: BaseBoardTopology, boardConfig: BoardConfig, rng: Rng): Harbor[] {
  const coastal = topo.coastalEdges;
  const totalCoastal = coastal.length;
  const harborCount = boardConfig.harborBag.length;

  const steps = shuffle(boardConfig.harborSteps, rng);
  const rotation = randInt(rng, totalCoastal);

  const slotEdges: string[] = [];
  let cursor = rotation;
  for (let i = 0; i < harborCount; i++) {
    slotEdges.push(coastal[cursor % totalCoastal]);
    cursor += steps[i];
  }

  // Shuffle harbor types preventing two identical specific harbors adjacent
  let types: HarborType[] = shuffle(boardConfig.harborBag, rng);
  for (let attempt = 0; attempt < 200; attempt++) {
    let ok = true;
    for (let i = 0; i < types.length; i++) {
      const a = types[i];
      const b = types[(i + 1) % types.length];
      if (a !== 'generic' && a === b) {
        ok = false;
        break;
      }
    }
    if (ok) break;
    types = shuffle(boardConfig.harborBag, rng);
  }

  return slotEdges.map((edgeId, idx) => {
    const [v1, v2] = topo.edgeToVertices[edgeId];
    return {
      id: `harbor_${idx}`,
      edgeId,
      v1,
      v2,
      type: types[idx],
      outwardNormal: computeOutwardNormal(topo, edgeId),
    };
  });
}

export function generateBoard(
  seed: string,
  options: GenerateBoardOptions = {},
): BoardData {
  const balanced = options.balanced ?? true;
  const maxIterations = options.maxIterations ?? 5000;
  const size: BoardSize = options.size ?? 'large';
  const boardConfig = getBoardConfig(size);
  const topo = getBaseTopology(size);
  const rng = createRng(seed);

  let hexes = assignRandomLayout(topo, boardConfig, rng);
  if (balanced) {
    hexes = optimizeFairness(topo, hexes, rng, maxIterations);
  }
  const harbors = generateHarbors(topo, boardConfig, rng);

  return {
    size,
    seed,
    balanced,
    hexes,
    hexOrder: topo.hexOrder,
    vertices: topo.vertices,
    vertexOrder: topo.vertexOrder,
    edges: topo.edges,
    edgeOrder: topo.edgeOrder,
    harbors,
    coastalEdges: topo.coastalEdges,
    hexToVertices: topo.hexToVertices,
    hexToNeighbors: topo.hexToNeighbors,
    vertexToHexes: topo.vertexToHexes,
    vertexToEdges: topo.vertexToEdges,
    vertexToVertices: topo.vertexToVertices,
    edgeToVertices: topo.edgeToVertices,
    edgeToHexes: topo.edgeToHexes,
  };
}
