import type { BoardData, PlayerState } from '../types.js';

/**
 * Computes the longest continuous simple-edge road path for a single player.
 * Opponent settlements/cities break paths passing through that vertex.
 */
export function computePlayerLongestRoad(
  board: BoardData,
  players: Record<string, PlayerState>,
  playerId: string,
): number {
  const player = players[playerId];
  if (!player || player.pieces.roads.length === 0) return 0;

  const ownedEdges = new Set(player.pieces.roads);
  const blockedVertices = new Set<string>();
  for (const [otherId, other] of Object.entries(players)) {
    if (otherId === playerId) continue;
    for (const v of other.pieces.settlements) blockedVertices.add(v);
    for (const v of other.pieces.cities) blockedVertices.add(v);
  }

  // Build adjacency of owned edges per vertex
  const adj = new Map<string, string[]>();
  for (const eId of ownedEdges) {
    const [v1, v2] = board.edgeToVertices[eId];
    if (!adj.has(v1)) adj.set(v1, []);
    if (!adj.has(v2)) adj.set(v2, []);
    adj.get(v1)!.push(eId);
    adj.get(v2)!.push(eId);
  }

  let best = 0;
  const usedEdges = new Set<string>();

  function dfs(vertexId: string, length: number): void {
    if (length > best) best = length;
    // Cannot pass *through* an opponent settlement/city (can arrive at it as an endpoint)
    if (length > 0 && blockedVertices.has(vertexId)) return;

    const incident = adj.get(vertexId);
    if (!incident) return;

    for (const eId of incident) {
      if (usedEdges.has(eId)) continue;
      usedEdges.add(eId);
      const [v1, v2] = board.edgeToVertices[eId];
      const nextV = v1 === vertexId ? v2 : v1;
      dfs(nextV, length + 1);
      usedEdges.delete(eId);
    }
  }

  for (const startV of adj.keys()) {
    // Can start at an unblocked vertex, OR start at a blocked vertex and move into an owned edge
    // Wait: if we start at a blocked vertex, length === 0 so dfs allows stepping out once!
    // That handles a road segment anchored between two opponent settlements or extending out from one.
    dfs(startV, 0);
  }

  return best;
}

/**
 * Recomputes Longest Road card ownership across all players per SPEC §4.10:
 * - Minimum 5 roads required.
 * - New holder only takes it if strictly longer than current holder.
 * - If current holder's road was broken and drops below 5 or below others:
 *   - If multiple players tie for longest (>= 5): nobody gets it unless current holder is among tied players (then keeps it).
 *   - If exactly one player has strict longest (>= 5), they take it.
 */
export function updateLongestRoad(
  board: BoardData,
  players: Record<string, PlayerState>,
  currentHolder: string | null,
): { holderId: string | null; length: number } {
  const lengths: Record<string, number> = {};
  let maxLen = 0;

  for (const pId of Object.keys(players)) {
    const len = computePlayerLongestRoad(board, players, pId);
    lengths[pId] = len;
    if (len > maxLen) maxLen = len;
  }

  if (maxLen < 5) {
    return { holderId: null, length: 0 };
  }

  const leaders = Object.keys(lengths).filter((id) => lengths[id] === maxLen);

  // If current holder still has >= 5 and is strictly or tied at maxLen, they keep it
  if (currentHolder && (lengths[currentHolder] ?? 0) >= 5) {
    if (lengths[currentHolder] === maxLen) {
      return { holderId: currentHolder, length: maxLen };
    }
    // Otherwise someone strictly beat currentHolder (or currentHolder's road shrunk below maxLen)
  }

  // No current holder, or current holder was beaten/broken
  if (leaders.length === 1) {
    return { holderId: leaders[0], length: maxLen };
  }

  // Multiple tied >= 5 and current holder is NOT among them (either null, <5, or <maxLen)
  return { holderId: null, length: 0 };
}
