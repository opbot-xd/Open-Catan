import { describe, expect, it } from 'vitest';
import {
  checkHardConstraints,
  evaluateBoardFairness,
  generateBoard,
  getBaseTopology,
  HARBOR_BAG,
  NUMBER_TOKENS,
  ROW_COUNTS,
  STANDARD_HARBOR_BAG,
  STANDARD_NUMBER_TOKENS,
  STANDARD_ROW_COUNTS,
  STANDARD_TERRAIN_BAG,
  TERRAIN_BAG,
} from '../src/index.js';

describe('5-6 player board geometry & generator', () => {
  it('has exact 3-4-5-6-5-4-3 hex topology and 38 coastal edges', () => {
    const topo = getBaseTopology();
    expect(topo.hexOrder.length).toBe(30);
    expect(topo.coastalEdges.length).toBe(38);

    const byRow = new Map<number, number>();
    for (const id of topo.hexOrder) {
      const r = topo.hexCoords[id].r;
      byRow.set(r, (byRow.get(r) ?? 0) + 1);
    }
    const counts = [-3, -2, -1, 0, 1, 2, 3].map((r) => byRow.get(r));
    expect(counts).toEqual([...ROW_COUNTS]);
  });

  it('is 100% deterministic for a given seed', () => {
    const a = generateBoard('seed-xyz-42', { balanced: true });
    const b = generateBoard('seed-xyz-42', { balanced: true });
    expect(a.hexes).toEqual(b.hexes);
    expect(a.harbors).toEqual(b.harbors);
  });

  it('satisfies all hard constraints, exact counts, and harbor rules across 10,000 seeds', () => {
    const topo = getBaseTopology();
    const expectedTerrains = TERRAIN_BAG.slice().sort();
    const expectedTokens = NUMBER_TOKENS.slice().sort((a, b) => a - b);
    const expectedHarbors = HARBOR_BAG.slice().sort();

    let totalPenalty = 0;
    let maxAdjSame = 0;
    let maxCluster = 0;

    const SEEDS = 10_000;
    for (let i = 0; i < SEEDS; i++) {
      // Run balanced on first 200 seeds and fast un-annealed on all 10k so total test stays fast while verifying 10k seeds
      const balanced = i < 200;
      const board = generateBoard(`s-${i}`, { balanced, maxIterations: balanced ? 800 : 0 });

      expect(board.size).toBe('large');
      expect(checkHardConstraints(topo, board.hexes)).toBe(true);

      for (const id of board.hexOrder) {
        const h = board.hexes[id];
        if (h.terrain === 'desert') {
          expect(h.numberToken).toBeNull();
        } else {
          expect(h.numberToken).not.toBeNull();
        }
      }

      const terrains = board.hexOrder.map((id) => board.hexes[id].terrain).sort();
      expect(terrains).toEqual(expectedTerrains);

      const tokens = board.hexOrder
        .map((id) => board.hexes[id].numberToken)
        .filter((t): t is number => t !== null)
        .sort((a, b) => a - b);
      expect(tokens).toEqual(expectedTokens);

      // Harbors count & no shared vertices
      expect(board.harbors.length).toBe(11);
      const harborTypes = board.harbors.map((h) => h.type).sort();
      expect(harborTypes).toEqual(expectedHarbors);

      const usedVertices = new Set<string>();
      for (const h of board.harbors) {
        expect(usedVertices.has(h.v1)).toBe(false);
        expect(usedVertices.has(h.v2)).toBe(false);
        usedVertices.add(h.v1);
        usedVertices.add(h.v2);
      }

      if (balanced) {
        const metrics = evaluateBoardFairness(topo, board.hexes);
        totalPenalty += metrics.penalty;
        if (metrics.adjacentSameNumberCount > maxAdjSame) maxAdjSame = metrics.adjacentSameNumberCount;
        if (metrics.maxSameTerrainCluster > maxCluster) maxCluster = metrics.maxSameTerrainCluster;
      }
    }

    const avgPenalty = totalPenalty / 200;
    console.log(
      `[Board 10k test] 10,000 seeds valid; 200 balanced avgPenalty=${avgPenalty.toFixed(2)}, maxAdjSame=${maxAdjSame}, maxCluster=${maxCluster}`,
    );
    expect(avgPenalty).toBeLessThan(30);
  }, 30_000);
});

describe('Classic 4-player board geometry & generator', () => {
  it('has exact 3-4-5-4-3 hex topology, 54 vertices, 72 edges, and 30 coastal edges', () => {
    const topo = getBaseTopology('standard');
    expect(topo.hexOrder.length).toBe(19);
    expect(topo.vertexOrder.length).toBe(54);
    expect(topo.edgeOrder.length).toBe(72);
    expect(topo.coastalEdges.length).toBe(30);

    const byRow = new Map<number, number>();
    for (const id of topo.hexOrder) {
      const r = topo.hexCoords[id].r;
      byRow.set(r, (byRow.get(r) ?? 0) + 1);
    }
    const counts = [-2, -1, 0, 1, 2].map((r) => byRow.get(r));
    expect(counts).toEqual([...STANDARD_ROW_COUNTS]);
  });

  it('is 100% deterministic for a given seed', () => {
    const a = generateBoard('std-seed-xyz-42', { balanced: true, size: 'standard' });
    const b = generateBoard('std-seed-xyz-42', { balanced: true, size: 'standard' });
    expect(a.size).toBe('standard');
    expect(a.hexes).toEqual(b.hexes);
    expect(a.harbors).toEqual(b.harbors);
  });

  it('satisfies all hard constraints, exact counts, and harbor rules across 10,000 seeds', () => {
    const topo = getBaseTopology('standard');
    const expectedTerrains = STANDARD_TERRAIN_BAG.slice().sort();
    const expectedTokens = STANDARD_NUMBER_TOKENS.slice().sort((a, b) => a - b);
    const expectedHarbors = STANDARD_HARBOR_BAG.slice().sort();

    let totalPenalty = 0;
    let maxAdjSame = 0;
    let maxCluster = 0;

    const SEEDS = 10_000;
    for (let i = 0; i < SEEDS; i++) {
      const balanced = i < 200;
      const board = generateBoard(`std-${i}`, {
        balanced,
        maxIterations: balanced ? 800 : 0,
        size: 'standard',
      });

      expect(board.size).toBe('standard');
      expect(checkHardConstraints(topo, board.hexes)).toBe(true);

      for (const id of board.hexOrder) {
        const h = board.hexes[id];
        if (h.terrain === 'desert') {
          expect(h.numberToken).toBeNull();
        } else {
          expect(h.numberToken).not.toBeNull();
        }
      }

      const terrains = board.hexOrder.map((id) => board.hexes[id].terrain).sort();
      expect(terrains).toEqual(expectedTerrains);

      const tokens = board.hexOrder
        .map((id) => board.hexes[id].numberToken)
        .filter((t): t is number => t !== null)
        .sort((a, b) => a - b);
      expect(tokens).toEqual(expectedTokens);

      // Harbors count & no shared vertices
      expect(board.harbors.length).toBe(9);
      const harborTypes = board.harbors.map((h) => h.type).sort();
      expect(harborTypes).toEqual(expectedHarbors);

      const usedVertices = new Set<string>();
      for (const h of board.harbors) {
        expect(usedVertices.has(h.v1)).toBe(false);
        expect(usedVertices.has(h.v2)).toBe(false);
        usedVertices.add(h.v1);
        usedVertices.add(h.v2);
      }

      if (balanced) {
        const metrics = evaluateBoardFairness(topo, board.hexes);
        totalPenalty += metrics.penalty;
        if (metrics.adjacentSameNumberCount > maxAdjSame) maxAdjSame = metrics.adjacentSameNumberCount;
        if (metrics.maxSameTerrainCluster > maxCluster) maxCluster = metrics.maxSameTerrainCluster;
      }
    }

    const avgPenalty = totalPenalty / 200;
    console.log(
      `[Standard 4p Board 10k test] 10,000 seeds valid; 200 balanced avgPenalty=${avgPenalty.toFixed(2)}, maxAdjSame=${maxAdjSame}, maxCluster=${maxCluster}`,
    );
    expect(avgPenalty).toBeLessThan(30);
  }, 30_000);
});
