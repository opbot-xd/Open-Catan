import type { BoardData, BoardSize, Edge, HexCoord, HexTile, Point2D, Vertex } from '../types.js';

export const HEX_SIZE = 60; // center to corner in SVG units
const SQRT3 = Math.sqrt(3);

// Pointy-top axial coords:
// - 'standard': 19 land hexes in rows of 3-4-5-4-3
// - 'large': 30 land hexes in rows of 3-4-5-6-5-4-3
export function getLandHexCoords(size: BoardSize = 'large'): HexCoord[] {
  const coords: HexCoord[] = [];
  if (size === 'standard') {
    for (let r = -2; r <= 2; r++) {
      for (let q = -2; q <= 2; q++) {
        const s = -q - r;
        if (s >= -2 && s <= 2) {
          coords.push({ q, r });
        }
      }
    }
    return coords;
  }
  for (let r = -3; r <= 3; r++) {
    for (let q = -3; q <= 2; q++) {
      const s = -q - r;
      if (s >= -2 && s <= 3) {
        coords.push({ q, r });
      }
    }
  }
  return coords;
}

export function hexIdFromCoord(q: number, r: number): string {
  return `h_${q}_${r}`;
}

export function axialToPixel(q: number, r: number, size = HEX_SIZE): Point2D {
  const x = size * SQRT3 * (q + r / 2);
  const y = size * 1.5 * r;
  return { x, y };
}

export function hexCornerPoint(center: Point2D, cornerIndex: number, size = HEX_SIZE): Point2D {
  const angleRad = ((60 * cornerIndex - 30) * Math.PI) / 180;
  return {
    x: center.x + size * Math.cos(angleRad),
    y: center.y + size * Math.sin(angleRad),
  };
}

function quantizeCoord(val: number): number {
  return Math.round(val * 100) / 100;
}

function vertexKey(x: number, y: number): string {
  return `${Math.round(x * 10)},${Math.round(y * 10)}`;
}

const AXIAL_DIRECTIONS: readonly HexCoord[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export interface BaseBoardTopology {
  hexCoords: Record<string, HexCoord>;
  hexCenters: Record<string, Point2D>;
  hexOrder: string[];
  vertices: Record<string, Vertex>;
  vertexOrder: string[];
  edges: Record<string, Edge>;
  edgeOrder: string[];
  coastalEdges: string[];
  hexToVertices: Record<string, string[]>;
  hexToNeighbors: Record<string, string[]>;
  vertexToHexes: Record<string, string[]>;
  vertexToEdges: Record<string, string[]>;
  vertexToVertices: Record<string, string[]>;
  edgeToVertices: Record<string, [string, string]>;
  edgeToHexes: Record<string, string[]>;
}

const cachedTopologies: Partial<Record<BoardSize, BaseBoardTopology>> = {};

export function getBaseTopology(size: BoardSize = 'large'): BaseBoardTopology {
  const cached = cachedTopologies[size];
  if (cached) return cached;

  const coords = getLandHexCoords(size);
  const hexCoords: Record<string, HexCoord> = {};
  const hexCenters: Record<string, Point2D> = {};
  const hexOrder: string[] = [];

  for (const c of coords) {
    const id = hexIdFromCoord(c.q, c.r);
    hexCoords[id] = c;
    hexCenters[id] = axialToPixel(c.q, c.r);
    hexOrder.push(id);
  }

  const keyToVertexId = new Map<string, string>();
  const vertices: Record<string, Vertex> = {};
  const vertexOrder: string[] = [];

  const hexToVertices: Record<string, string[]> = {};
  const vertexToHexes: Record<string, string[]> = {};
  const edges: Record<string, Edge> = {};
  const edgeOrder: string[] = [];
  const edgePairToId = new Map<string, string>();
  const edgeToVertices: Record<string, [string, string]> = {};
  const edgeToHexes: Record<string, string[]> = {};
  const vertexToEdges: Record<string, string[]> = {};
  const vertexToVertices: Record<string, string[]> = {};

  for (const hId of hexOrder) {
    const center = hexCenters[hId];
    const hVerts: string[] = [];

    for (let i = 0; i < 6; i++) {
      const pt = hexCornerPoint(center, i);
      const qx = quantizeCoord(pt.x);
      const qy = quantizeCoord(pt.y);
      const k = vertexKey(qx, qy);
      let vId = keyToVertexId.get(k);
      if (!vId) {
        vId = `v_${vertexOrder.length}`;
        keyToVertexId.set(k, vId);
        vertices[vId] = { id: vId, x: qx, y: qy };
        vertexOrder.push(vId);
        vertexToHexes[vId] = [];
        vertexToEdges[vId] = [];
        vertexToVertices[vId] = [];
      }
      hVerts.push(vId);
      if (!vertexToHexes[vId].includes(hId)) {
        vertexToHexes[vId].push(hId);
      }
    }

    hexToVertices[hId] = hVerts;

    for (let i = 0; i < 6; i++) {
      const a = hVerts[i];
      const b = hVerts[(i + 1) % 6];
      const [v1, v2] = a < b ? [a, b] : [b, a];
      const pairKey = `${v1}|${v2}`;
      let eId = edgePairToId.get(pairKey);
      if (!eId) {
        eId = `e_${edgeOrder.length}`;
        edgePairToId.set(pairKey, eId);
        edges[eId] = { id: eId, v1, v2 };
        edgeOrder.push(eId);
        edgeToVertices[eId] = [v1, v2];
        edgeToHexes[eId] = [];
        vertexToEdges[v1].push(eId);
        vertexToEdges[v2].push(eId);
        vertexToVertices[v1].push(v2);
        vertexToVertices[v2].push(v1);
      }
      if (!edgeToHexes[eId].includes(hId)) {
        edgeToHexes[eId].push(hId);
      }
    }
  }

  // Hex neighbor adjacency
  const hexToNeighbors: Record<string, string[]> = {};
  const hexSet = new Set(hexOrder);
  for (const hId of hexOrder) {
    const { q, r } = hexCoords[hId];
    const neighbors: string[] = [];
    for (const d of AXIAL_DIRECTIONS) {
      const nId = hexIdFromCoord(q + d.q, r + d.r);
      if (hexSet.has(nId)) neighbors.push(nId);
    }
    hexToNeighbors[hId] = neighbors;
  }

  // Walk coastal edges clockwise around the perimeter
  const coastalSet = new Set(edgeOrder.filter((eId) => edgeToHexes[eId].length === 1));
  const coastalEdges = orderCoastalEdgesClockwise(coastalSet, edges, vertices);

  const topo: BaseBoardTopology = {
    hexCoords,
    hexCenters,
    hexOrder,
    vertices,
    vertexOrder,
    edges,
    edgeOrder,
    coastalEdges,
    hexToVertices,
    hexToNeighbors,
    vertexToHexes,
    vertexToEdges,
    vertexToVertices,
    edgeToVertices,
    edgeToHexes,
  };
  cachedTopologies[size] = topo;
  return topo;
}

function orderCoastalEdgesClockwise(
  coastalSet: Set<string>,
  edges: Record<string, Edge>,
  vertices: Record<string, Vertex>,
): string[] {
  if (coastalSet.size === 0) return [];
  const adj = new Map<string, string[]>();
  for (const eId of coastalSet) {
    const { v1, v2 } = edges[eId];
    if (!adj.has(v1)) adj.set(v1, []);
    if (!adj.has(v2)) adj.set(v2, []);
    adj.get(v1)!.push(eId);
    adj.get(v2)!.push(eId);
  }

  // Pick topmost vertex (smallest y, then smallest x)
  const coastalVerts = Array.from(adj.keys()).sort((a, b) => {
    const va = vertices[a];
    const vb = vertices[b];
    if (va.y !== vb.y) return va.y - vb.y;
    return va.x - vb.x;
  });

  const startV = coastalVerts[0];
  const candidateEdges = adj.get(startV)!;
  // Choose the edge going more clockwise (larger x / positive angle from top)
  const firstEdge = candidateEdges.slice().sort((ea, eb) => {
    const otherA = edges[ea].v1 === startV ? edges[ea].v2 : edges[ea].v1;
    const otherB = edges[eb].v1 === startV ? edges[eb].v2 : edges[eb].v1;
    return vertices[otherB].x - vertices[otherA].x;
  })[0];

  const ordered: string[] = [firstEdge];
  const visited = new Set<string>([firstEdge]);
  let currV = edges[firstEdge].v1 === startV ? edges[firstEdge].v2 : edges[firstEdge].v1;

  while (ordered.length < coastalSet.size) {
    const nextEdge = (adj.get(currV) ?? []).find((eId) => !visited.has(eId));
    if (!nextEdge) break;
    ordered.push(nextEdge);
    visited.add(nextEdge);
    currV = edges[nextEdge].v1 === currV ? edges[nextEdge].v2 : edges[nextEdge].v1;
  }

  return ordered;
}

export function buildEmptyHexMap(topo: BaseBoardTopology): Record<string, HexTile> {
  const hexes: Record<string, HexTile> = {};
  for (const id of topo.hexOrder) {
    hexes[id] = {
      id,
      q: topo.hexCoords[id].q,
      r: topo.hexCoords[id].r,
      center: topo.hexCenters[id],
      terrain: 'desert',
      numberToken: null,
    };
  }
  return hexes;
}

export function computeOutwardNormal(
  topo: BaseBoardTopology,
  edgeId: string,
): Point2D {
  const [v1Id, v2Id] = topo.edgeToVertices[edgeId];
  const v1 = topo.vertices[v1Id];
  const v2 = topo.vertices[v2Id];
  const midX = (v1.x + v2.x) / 2;
  const midY = (v1.y + v2.y) / 2;
  const landHexId = topo.edgeToHexes[edgeId][0];
  const hexCenter = topo.hexCenters[landHexId];
  const dx = midX - hexCenter.x;
  const dy = midY - hexCenter.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

export type { BoardData };
