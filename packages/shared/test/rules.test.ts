import { describe, expect, it } from 'vitest';
import {
  applyAction,
  canAffordAnySbpAction,
  computePlayerLongestRoad,
  computePublicVP,
  computeTotalVP,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getMaritimeRates,
  PLAYER_COLORS,
  getActivePlayerId,
  planMaritimeTrade,
  redactEvent,
  redactState,
  RESOURCES,
  STANDARD_BANK_INITIAL_COUNT,
  STANDARD_DEV_DECK_COMPOSITION,
  startGameState,
  type DevCardType,
  type GameState,
  type Resource,
} from '../src/index.js';

function makeStartedGame(playerCount = 4, sbpEnabled = true): GameState {
  const settings = createDefaultSettings('test-seed-1', 3);
  settings.sbpEnabled = sbpEnabled;
  const lobby = createLobbyState(settings);
  const order: string[] = [];
  for (let i = 0; i < playerCount; i++) {
    const id = `p${i + 1}`;
    lobby.players[id] = createPlayerState(id, i, `Player ${i + 1}`, PLAYER_COLORS[i], i === 0);
    order.push(id);
  }
  return startGameState(lobby, order, 'deck-seed-1', 0).state;
}

function completeSetup(state: GameState): GameState {
  let cur = state;
  while (cur.phase === 'setup' && cur.setup) {
    const pId = cur.turnOrder[cur.setup.orderIndex];
    if (cur.setup.step === 'settlement') {
      const legal = getLegalSettlementVertices(cur, pId, true);
      const res = applyAction(cur, pId, { type: 'placeSetupSettlement', vertexId: legal[0] });
      if ('error' in res) throw new Error(res.error);
      cur = res.state;
    } else {
      const legal = getLegalRoadEdges(cur, pId, cur.setup.lastSettlementVertexId);
      const res = applyAction(cur, pId, { type: 'placeSetupRoad', edgeId: legal[0] });
      if ('error' in res) throw new Error(res.error);
      cur = res.state;
    }
  }
  return cur;
}

function giveRes(state: GameState, playerId: string, partial: Partial<Record<Resource, number>>): void {
  for (const r of RESOURCES) {
    const amt = partial[r] ?? 0;
    state.players[playerId].resources[r] += amt;
    state.bank[r] = Math.max(0, state.bank[r] - amt);
  }
}

describe('Catan 5-6p Rules Engine', () => {
  it('enforces setup snake order, distance rule, and second-settlement payout', () => {
    let s = makeStartedGame(4);
    const seenOrder: string[] = [];
    let secondRoundPayoutCount = 0;

    while (s.phase === 'setup' && s.setup) {
      const pId = s.turnOrder[s.setup.orderIndex];
      if (s.setup.step === 'settlement') {
        seenOrder.push(pId);
        const legal = getLegalSettlementVertices(s, pId, true);
        // Verify distance rule: adjacent vertex to any placed settlement is NOT in legal
        for (const p of Object.values(s.players)) {
          for (const sv of p.pieces.settlements) {
            expect(legal).not.toContain(sv);
            for (const adj of s.board.vertexToVertices[sv]) {
              expect(legal).not.toContain(adj);
            }
          }
        }
        // Pick a vertex adjacent to >= 1 producing hex when in round 2
        let pick = legal[0];
        if (s.setup.round === 2) {
          pick =
            legal.find((v) =>
              s.board.vertexToHexes[v].some((h) => s.board.hexes[h].terrain !== 'desert'),
            ) ?? legal[0];
        }
        const res = applyAction(s, pId, { type: 'placeSetupSettlement', vertexId: pick });
        expect('state' in res).toBe(true);
        if ('state' in res) {
          s = res.state;
          const ev = res.events[0];
          if (ev.type === 'setupSettlementPlaced' && s.setup?.round === 2 && ev.granted) {
            secondRoundPayoutCount += Object.values(ev.granted).reduce((a, b) => a + (b ?? 0), 0);
          }
        }
      } else {
        // Road must connect to lastSettlementVertexId
        const lastV = s.setup.lastSettlementVertexId!;
        const otherEdge = s.board.edgeOrder.find(
          (e) => !s.board.vertexToEdges[lastV].includes(e),
        )!;
        const bad = applyAction(s, pId, { type: 'placeSetupRoad', edgeId: otherEdge });
        expect('error' in bad).toBe(true);

        const legal = getLegalRoadEdges(s, pId, lastV);
        const res = applyAction(s, pId, { type: 'placeSetupRoad', edgeId: legal[0] });
        expect('state' in res).toBe(true);
        if ('state' in res) s = res.state;
      }
    }

    expect(seenOrder).toEqual(['p1', 'p2', 'p3', 'p4', 'p4', 'p3', 'p2', 'p1']);
    expect(secondRoundPayoutCount).toBeGreaterThan(0);
    expect(s.phase).toBe('roll');
    expect(s.turnOrder[s.turnIndex]).toBe('p1');
  });

  it('handles production, manual claim mechanic, auto-collect, and claim expiry', () => {
    let s = completeSetup(makeStartedGame(3, false));
    // Place p1 settlement and p2 city on a known producing hex with token 5
    const hex5 = s.board.hexOrder.find(
      (id) => s.board.hexes[id].numberToken === 5 && id !== s.robberHexId,
    )!;
    const verts = s.board.hexToVertices[hex5];
    // Reset pieces cleanly to test deterministic production
    for (const p of Object.values(s.players)) {
      p.pieces = { settlements: [], cities: [], roads: [] };
      p.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.autoCollect = false;
    }
    s.players.p1.pieces.settlements.push(verts[0]);
    s.players.p2.pieces.cities.push(verts[2]);
    const terrain = s.board.hexes[hex5].terrain;
    const prodRes: Resource =
      terrain === 'forest'
        ? 'lumber'
        : terrain === 'hills'
          ? 'brick'
          : terrain === 'pasture'
            ? 'wool'
            : terrain === 'fields'
              ? 'grain'
              : 'ore';

    // Roll 5
    const r1 = applyAction(s, 'p1', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 2, d2: 3, seed: 's1', rollId: 'r1' }),
    });
    expect('state' in r1).toBe(true);
    if (!('state' in r1)) return;
    s = r1.state;

    // Pending claims reserved, NOT in hand yet
    expect(s.players.p1.resources[prodRes]).toBe(0);
    expect(s.players.p1.pendingClaims[prodRes]).toBe(1);
    expect(s.players.p2.resources[prodRes]).toBe(0);
    expect(s.players.p2.pendingClaims[prodRes]).toBe(2);

    // p1 claims manually, p2 leaves unclaimed
    const c1 = applyAction(s, 'p1', { type: 'claimResource', resource: prodRes });
    expect('state' in c1).toBe(true);
    if (!('state' in c1)) return;
    s = c1.state;
    expect(s.players.p1.resources[prodRes]).toBe(1);
    expect(s.players.p1.pendingClaims[prodRes]).toBe(0);

    // End turn -> p2 rolls -> p2's unclaimed cards expire back to bank!
    const bankBeforeExpire = s.bank[prodRes];
    const e1 = applyAction(s, 'p1', { type: 'endTurn' });
    if (!('state' in e1)) throw new Error(e1.error);
    s = e1.state;

    s.players.p2.autoCollect = true;
    const r2 = applyAction(s, 'p2', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 2, d2: 3, seed: 's2', rollId: 'r2' }),
    });
    if (!('state' in r2)) throw new Error(r2.error);
    s = r2.state;

    // Old 2 returned to bank (+2), then new roll reserved 1 for p1 (-1) and auto-collected 2 for p2 (-2)
    expect(s.bank[prodRes]).toBe(bankBeforeExpire + 2 - 1 - 2);
    expect(s.players.p2.resources[prodRes]).toBe(2);
    expect(s.players.p2.pendingClaims[prodRes]).toBe(0);
  });

  it('applies bank shortage rule (single owed gets remainder vs multiple owed get nothing)', () => {
    let s = completeSetup(makeStartedGame(3, false));
    const hex9 = s.board.hexOrder.find(
      (id) => s.board.hexes[id].numberToken === 9 && id !== s.robberHexId,
    )!;
    const verts = s.board.hexToVertices[hex9];
    for (const p of Object.values(s.players)) {
      p.pieces = { settlements: [], cities: [], roads: [] };
      p.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.autoCollect = false;
    }
    const resMap = { forest: 'lumber', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'ore' } as const;
    const resType = resMap[s.board.hexes[hex9].terrain as keyof typeof resMap];

    // Case 1: Only p1 owed 2 (city), bank has 1 -> p1 gets 1
    s.players.p1.pieces.cities.push(verts[0]);
    s.bank[resType] = 1;
    const r1 = applyAction(s, 'p1', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 4, d2: 5, seed: 's1', rollId: 'r1' }),
    });
    if (!('state' in r1)) throw new Error(r1.error);
    expect(r1.state.players.p1.pendingClaims[resType]).toBe(1);
    expect(r1.state.bank[resType]).toBe(0);

    // Case 2: p1 and p2 both owed 1 each (total 2), bank has 1 -> nobody gets any
    s.players.p1.pieces.cities = [];
    s.players.p1.pieces.settlements.push(verts[0]);
    s.players.p2.pieces.settlements.push(verts[2]);
    s.bank[resType] = 1;
    const r2 = applyAction(s, 'p1', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 4, d2: 5, seed: 's2', rollId: 'r2' }),
    });
    if (!('state' in r2)) throw new Error(r2.error);
    expect(r2.state.players.p1.pendingClaims[resType]).toBe(0);
    expect(r2.state.players.p2.pendingClaims[resType]).toBe(0);
    expect(r2.state.bank[resType]).toBe(1);
  });

  it('blocks production on robber hex, enforces 7 discard (>7, round down), and redacts steal visibility', () => {
    let s = completeSetup(makeStartedGame(3, false));
    const hex6 = s.board.hexOrder.find((id) => s.board.hexes[id].numberToken === 6)!;
    const verts = s.board.hexToVertices[hex6];
    const sharedVert = verts.find((v) => s.board.vertexToHexes[v].length >= 2)!;
    for (const p of Object.values(s.players)) {
      p.pieces = { settlements: [], cities: [], roads: [] };
      p.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    }
    s.players.p2.pieces.settlements.push(sharedVert);
    s.robberHexId = hex6;
    // Rolling 6 produces nothing because robber is on hex6
    const r6 = applyAction(s, 'p1', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 3, d2: 3, seed: 'r6', rollId: 'r6' }),
    });
    if (!('state' in r6)) throw new Error(r6.error);
    expect(Object.values(r6.state.players.p2.pendingClaims).reduce((a, b) => a + b, 0)).toBe(0);

    // Reset to roll phase; test rolling 7 with p2 having 9 cards (discards 4) and p3 having 7 cards (exempt)
    s.phase = 'roll';
    giveRes(s, 'p2', { lumber: 5, ore: 4 }); // 9 cards -> discard 4
    giveRes(s, 'p3', { wool: 7 }); // 7 cards -> exempt
    const r7 = applyAction(s, 'p1', { type: 'rollDice' }, {
      rollDice: () => ({ d1: 3, d2: 4, seed: 'r7', rollId: 'r7' }),
    });
    if (!('state' in r7)) throw new Error(r7.error);
    s = r7.state;
    expect(s.phase).toBe('discard');
    expect(s.discardRequired).toEqual({ p2: 4 });

    const badDiscard = applyAction(s, 'p2', { type: 'discardCards', resources: { lumber: 3 } });
    expect('error' in badDiscard).toBe(true);
    const okDiscard = applyAction(s, 'p2', { type: 'discardCards', resources: { lumber: 2, ore: 2 } });
    if (!('state' in okDiscard)) throw new Error(okDiscard.error);
    s = okDiscard.state;
    expect(s.phase).toBe('robber_move');

    // Cannot move robber to same hex
    const sameHex = applyAction(s, 'p1', { type: 'moveRobber', hexId: s.robberHexId });
    expect('error' in sameHex).toBe(true);

    // Move robber to another hex adjacent to p2
    const targetHex = s.board.hexOrder.find(
      (id) => id !== s.robberHexId && s.board.hexToVertices[id].includes(sharedVert),
    )!;
    const moved = applyAction(s, 'p1', { type: 'moveRobber', hexId: targetHex });
    if (!('state' in moved)) throw new Error(moved.error);
    s = moved.state;
    expect(s.phase).toBe('robber_steal');
    expect(s.robberCandidates).toEqual(['p2']);

    const stolenRes = applyAction(s, 'p1', { type: 'stealCard', victimId: 'p2' }, { pickIndex: () => 0 });
    if (!('state' in stolenRes)) throw new Error(stolenRes.error);
    const stealEv = stolenRes.events.find((e) => e.type === 'cardStolen')!;
    expect(redactEvent(stealEv, 'p1')).toHaveProperty('resource');
    expect(redactEvent(stealEv, 'p2')).toHaveProperty('resource');
    expect(redactEvent(stealEv, 'p3')).not.toHaveProperty('resource');

    // Verify state redaction hides opponent resources & devCards
    const redactedForP3 = redactState(stolenRes.state, 'p3');
    expect(redactedForP3.self?.id).toBe('p3');
    expect((redactedForP3.players.p2 as unknown as Record<string, unknown>).resources).toBeUndefined();
    expect((redactedForP3.players.p2 as unknown as Record<string, unknown>).devCards).toBeUndefined();
  });

  it('supports Knight pre-roll and strictly-greater Largest Army transfer', () => {
    let s = completeSetup(makeStartedGame(3, false));
    s.players.p1.devCards.push(
      { id: 'k1', type: 'knight', boughtTurn: 0 },
      { id: 'k2', type: 'knight', boughtTurn: 0 },
      { id: 'k3', type: 'knight', boughtTurn: 0 },
    );
    s.players.p2.playedKnights = 3;
    s.largestArmyHolder = 'p2';
    s.largestArmyCount = 3;

    // Pre-roll knight on p1's turn 1
    s.turnNumber = 1;
    const pk = applyAction(s, 'p1', { type: 'playKnight' });
    if (!('state' in pk)) throw new Error(pk.error);
    s = pk.state;
    expect(s.phase).toBe('robber_move');
    expect(s.returnPhase).toBe('roll');
    // 1 knight -> still p2's Largest Army
    expect(s.largestArmyHolder).toBe('p2');

    // Complete robber move (to desert with no adjacent opponents)
    const emptyHex = s.board.hexOrder.find(
      (id) =>
        id !== s.robberHexId &&
        s.board.hexToVertices[id].every((v) =>
          Object.values(s.players).every(
            (p) => !p.pieces.settlements.includes(v) && !p.pieces.cities.includes(v),
          ),
        ),
    ) ?? s.board.hexOrder.find((id) => id !== s.robberHexId)!;

    const mv = applyAction(s, 'p1', { type: 'moveRobber', hexId: emptyHex });
    if (!('state' in mv)) throw new Error(mv.error);
    s = mv.state;
    if (s.phase === 'robber_steal') {
      const st = applyAction(s, 'p1', { type: 'stealCard', victimId: s.robberCandidates[0] });
      if (!('state' in st)) throw new Error(st.error);
      s = st.state;
    }
    expect(s.phase).toBe('roll');

    // Cannot play a 2nd dev card this turn
    const pk2 = applyAction(s, 'p1', { type: 'playKnight' });
    expect('error' in pk2).toBe(true);

    // Simulate turn 2 & 3 where p1 hits 3 then 4 knights -> strictly exceeds p2's 3
    s.players.p1.playedKnights = 3;
    s.turnNumber = 2;
    s.players.p1.playedDevThisTurn = false;
    const pk3 = applyAction(s, 'p1', { type: 'playKnight' });
    if (!('state' in pk3)) throw new Error(pk3.error);
    expect(pk3.state.players.p1.playedKnights).toBe(4);
    expect(pk3.state.players.p1.playedDevCards.knight).toBe(2);
    expect(pk3.state.largestArmyHolder).toBe('p1');
    expect(pk3.state.largestArmyCount).toBe(4);
  });

  it('computes Longest Road with cycles, branches, opponent breaks, and tie-resolution', () => {
    let s = completeSetup(makeStartedGame(3, false));
    for (const p of Object.values(s.players)) {
      p.pieces = { settlements: [], cities: [], roads: [] };
    }
    // Find a hex and build a 6-edge cycle around it for p1 -> length 6
    const centerHex = s.board.hexOrder[14];
    const verts = s.board.hexToVertices[centerHex];
    const cycleEdges: string[] = [];
    for (let i = 0; i < 6; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % 6];
      const e = s.board.edgeOrder.find(
        (id) =>
          (s.board.edgeToVertices[id][0] === a && s.board.edgeToVertices[id][1] === b) ||
          (s.board.edgeToVertices[id][0] === b && s.board.edgeToVertices[id][1] === a),
      )!;
      cycleEdges.push(e);
    }
    s.players.p1.pieces.roads = cycleEdges.slice();
    expect(computePlayerLongestRoad(s.board, s.players, 'p1')).toBe(6);

    // Opponent p2 builds a settlement on verts[0] AND verts[3] breaking the cycle into two 3-road halves
    s.players.p2.pieces.settlements.push(verts[0], verts[3]);
    expect(computePlayerLongestRoad(s.board, s.players, 'p1')).toBe(3);

    // Test breaking holder via buildSettlement during game + tie resolution:
    // Give p1 a 6-road straight path broken at index 1 by p2 settlement? Better: 5-road path for p2, 5-road for p3, 6-road for p1
    for (const p of Object.values(s.players)) p.pieces = { settlements: [], cities: [], roads: [] };
    // Build a simple chain of edges via DFS path search
    const buildChain = (
      startV: string,
      count: number,
      excludeEdges: Set<string>,
      excludeVerts: Set<string>,
    ): { edges: string[]; verts: string[] } | null => {
      const edges: string[] = [];
      const chainVerts: string[] = [startV];
      const dfs = (cur: string): boolean => {
        if (edges.length === count) return true;
        for (const nextE of s.board.vertexToEdges[cur]) {
          if (excludeEdges.has(nextE) || edges.includes(nextE)) continue;
          const [v1, v2] = s.board.edgeToVertices[nextE];
          const other = v1 === cur ? v2 : v1;
          if (excludeVerts.has(other) || chainVerts.includes(other)) continue;
          edges.push(nextE);
          chainVerts.push(other);
          if (dfs(other)) return true;
          edges.pop();
          chainVerts.pop();
        }
        return false;
      };
      return dfs(startV) ? { edges, verts: chainVerts } : null;
    };

    const p1Chain = buildChain(s.board.vertexOrder[10], 6, new Set(), new Set())!;
    expect(p1Chain).not.toBeNull();
    s.players.p1.pieces.roads = p1Chain.edges.slice();
    const usedEdges = new Set(p1Chain.edges);
    const usedVerts = new Set(p1Chain.verts);
    for (const v of p1Chain.verts) {
      for (const adjV of s.board.vertexToVertices[v]) usedVerts.add(adjV);
    }

    // p2 builds 5 roads somewhere else (not touching p1)
    let p2Chain: { edges: string[]; verts: string[] } | null = null;
    for (const v of s.board.vertexOrder) {
      if (usedVerts.has(v)) continue;
      p2Chain = buildChain(v, 5, usedEdges, usedVerts);
      if (p2Chain) break;
    }
    expect(p2Chain).not.toBeNull();
    s.players.p2.pieces.roads = p2Chain!.edges;
    p2Chain!.edges.forEach((e) => usedEdges.add(e));
    for (const v of p2Chain!.verts) {
      usedVerts.add(v);
      for (const adjV of s.board.vertexToVertices[v]) usedVerts.add(adjV);
    }

    // p3 also builds 5 roads
    let p3Chain: { edges: string[]; verts: string[] } | null = null;
    for (const v of s.board.vertexOrder) {
      if (usedVerts.has(v)) continue;
      p3Chain = buildChain(v, 5, usedEdges, usedVerts);
      if (p3Chain) break;
    }
    expect(p3Chain).not.toBeNull();
    s.players.p3.pieces.roads = p3Chain!.edges;

    // Verify branch doesn't inflate simple path length
    const branchVert = p1Chain.verts[3];
    const branchEdge = s.board.vertexToEdges[branchVert].find((e) => !s.players.p1.pieces.roads.includes(e))!;
    s.players.p1.pieces.roads.push(branchEdge);
    expect(computePlayerLongestRoad(s.board, s.players, 'p1')).toBe(6);
    s.players.p1.pieces.roads.pop();

    // Give p1 Longest Road (6)
    s.longestRoadHolder = 'p1';
    s.longestRoadLength = 6;

    // Now on p2's turn, p2 builds a settlement on p1Chain.verts[2] (splitting p1's 6 into 2 and 4 -> <5!)
    // Since p2 and p3 tie at 5 and p1 is NOT among them -> holder becomes null!
    s.phase = 'main';
    s.turnIndex = 1; // p2
    // Connect a p2 road to p1Chain.verts[2] so settlement placement is legal, wait - let's use a 6th road or ensure p2 settlement doesn't increase p2's road
    // Actually just give p2 a road ending at p1Chain.verts[2] (no, that'd touch). Simpler: give p2 one edge adjacent to p1Chain.verts[2] not in p1Chain, with length 1 (isolated), and build settlement!
    const breakVert = p1Chain.verts[2];
    const sideEdge = s.board.vertexToEdges[breakVert].find((e) => !p1Chain.edges.includes(e))!;
    s.players.p2.pieces.roads.push(sideEdge);
    giveRes(s, 'p2', { lumber: 1, brick: 1, wool: 1, grain: 1 });
    const bs = applyAction(s, 'p2', { type: 'buildSettlement', vertexId: breakVert });
    if (!('state' in bs)) throw new Error(bs.error);
    // p1 dropped to 4; p2 & p3 tied at 5 -> nobody holds Longest Road!
    expect(bs.state.longestRoadHolder).toBeNull();
    expect(bs.state.longestRoadLength).toBe(0);

    // Opponent settlement blocks road connectivity through breakVert
    const unusedTouchingBreak = s.board.vertexToEdges[breakVert].find(
      (e) => e !== sideEdge && !p1Chain.edges.includes(e),
    );
    if (unusedTouchingBreak) {
      const legalP1 = getLegalRoadEdges(bs.state, 'p1');
      const [ev1, ev2] = s.board.edgeToVertices[unusedTouchingBreak];
      const otherEnd = ev1 === breakVert ? ev2 : ev1;
      const otherTouchesP1 = s.board.vertexToEdges[otherEnd].some((e) =>
        bs.state.players.p1.pieces.roads.includes(e),
      );
      if (!otherTouchesP1) {
        expect(legalP1).not.toContain(unusedTouchingBreak);
      }
    }

    // Tie-resolution when holder IS among tied players
    const s2 = bs.state;
    const p2ExtEdge = s2.board.vertexToEdges[p2Chain!.verts[p2Chain!.verts.length - 1]].find(
      (e) => !s2.players.p2.pieces.roads.includes(e) && !usedEdges.has(e),
    );
    if (p2ExtEdge) {
      giveRes(s2, 'p2', { lumber: 1, brick: 1 });
      const b2 = applyAction(s2, 'p2', { type: 'buildRoad', edgeId: p2ExtEdge });
      if (!('state' in b2)) throw new Error(b2.error);
      expect(b2.state.longestRoadHolder).toBe('p2');
      expect(b2.state.longestRoadLength).toBe(6);

      const p3ExtEdge = b2.state.board.vertexToEdges[p3Chain!.verts[p3Chain!.verts.length - 1]].find(
        (e) =>
          !b2.state.players.p3.pieces.roads.includes(e) &&
          !b2.state.players.p2.pieces.roads.includes(e) &&
          !b2.state.players.p1.pieces.roads.includes(e),
      );
      if (p3ExtEdge) {
        b2.state.turnIndex = 2; // p3
        giveRes(b2.state, 'p3', { lumber: 1, brick: 1 });
        const b3 = applyAction(b2.state, 'p3', { type: 'buildRoad', edgeId: p3ExtEdge });
        if (!('state' in b3)) throw new Error(b3.error);
        expect(b3.state.longestRoadHolder).toBe('p2');
        expect(b3.state.longestRoadLength).toBe(6);
      }
    }
  });

  it('enforces dev card same-turn restriction, 1-per-turn, Road Building 0/1/2 spots, Year of Plenty, Monopoly, VP exception', () => {
    let s = completeSetup(makeStartedGame(3, false));
    s.phase = 'main';
    s.turnIndex = 0; // p1
    s.turnNumber = 1;
    s.devDeck = ['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'vp'];
    giveRes(s, 'p1', { ore: 5, wool: 5, grain: 5 });

    // Buy Knight on turn 1 -> cannot play on turn 1
    const b1 = applyAction(s, 'p1', { type: 'buyDevCard' });
    if (!('state' in b1)) throw new Error(b1.error);
    s = b1.state;
    const sameTurn = applyAction(s, 'p1', { type: 'playKnight' });
    expect('error' in sameTurn).toBe(true);

    // Give p1 pre-owned Year of Plenty, Monopoly, Road Building, and VP cards
    s.players.p1.devCards.push(
      { id: 'yop1', type: 'yearOfPlenty', boughtTurn: 0 },
      { id: 'mono1', type: 'monopoly', boughtTurn: 0 },
      { id: 'rb1', type: 'roadBuilding', boughtTurn: 0 },
      { id: 'vp1', type: 'vp', boughtTurn: 1 },
    );

    // Year of Plenty limited by bank stock (only 1 ore left in bank)
    s.bank.ore = 1;
    s.bank.brick = 5;
    const yop = applyAction(s, 'p1', { type: 'playYearOfPlenty', resources: ['ore', 'ore'] });
    if (!('state' in yop)) throw new Error(yop.error);
    expect(yop.events).toContainEqual({
      type: 'yearOfPlentyTaken',
      playerId: 'p1',
      resources: ['ore'],
    });
    s = yop.state;

    // 1 non-VP dev card per turn
    const secondDev = applyAction(s, 'p1', { type: 'playMonopoly', resource: 'brick' });
    expect('error' in secondDev).toBe(true);

    // Next turn: Monopoly steals all brick from p2 & p3
    s.turnNumber = 2;
    s.players.p1.playedDevThisTurn = false;
    s.players.p2.resources.brick = 3;
    s.players.p3.resources.brick = 2;
    const p1BrickBefore = s.players.p1.resources.brick;
    const mono = applyAction(s, 'p1', { type: 'playMonopoly', resource: 'brick' });
    if (!('state' in mono)) throw new Error(mono.error);
    s = mono.state;
    expect(s.players.p1.resources.brick).toBe(p1BrickBefore + 5);
    expect(s.players.p2.resources.brick).toBe(0);
    expect(s.players.p3.resources.brick).toBe(0);

    // Road Building with 1 road left in supply -> places 1 free road and returns to main
    s.turnNumber = 3;
    s.players.p1.playedDevThisTurn = false;
    while (s.players.p1.pieces.roads.length < 14) {
      s.players.p1.pieces.roads.push(s.board.edgeOrder[s.players.p1.pieces.roads.length + 30]);
    }
    const rb = applyAction(s, 'p1', { type: 'playRoadBuilding' });
    if (!('state' in rb)) throw new Error(rb.error);
    s = rb.state;
    expect(s.phase).toBe('road_building');
    expect(s.roadBuildingRemaining).toBe(1);
    const legalFree = getLegalRoadEdges(s, 'p1');
    const fr = applyAction(s, 'p1', { type: 'placeFreeRoad', edgeId: legalFree[0] });
    if (!('state' in fr)) throw new Error(fr.error);
    s = fr.state;
    expect(s.phase).toBe('main');

    // Road Building with 0 pieces left -> immediately stays in main
    s.turnNumber = 4;
    s.players.p1.playedDevThisTurn = false;
    s.players.p1.devCards.push({ id: 'rb2', type: 'roadBuilding', boughtTurn: 0 });
    const rb0 = applyAction(s, 'p1', { type: 'playRoadBuilding' });
    if (!('state' in rb0)) throw new Error(rb0.error);
    expect(rb0.state.phase).toBe('main');

    // Public used-dev tracking counts every played non-VP card and never leaks held VP cards
    expect(rb0.state.players.p1.playedDevCards).toEqual({
      knight: 0,
      roadBuilding: 2,
      yearOfPlenty: 1,
      monopoly: 1,
    });
    const redactedP1 = redactState(rb0.state, 'p2').players.p1;
    expect(redactedP1.playedDevCards).toEqual({
      knight: 0,
      roadBuilding: 2,
      yearOfPlenty: 1,
      monopoly: 1,
    });
    expect('vp' in redactedP1.playedDevCards).toBe(false);
    expect(redactedP1.revealedVPCards).toBeUndefined();
  });

  it('validates maritime rates (4/3/2) and player trade races', () => {
    let s = completeSetup(makeStartedGame(3, false));
    s.phase = 'main';
    s.turnIndex = 0;
    s.players.p1.pieces.settlements = [];
    // Place p1 on a 2:1 harbor and a 3:1 harbor
    const h21 = s.board.harbors.find((h) => h.type !== 'generic')!;
    const h31 = s.board.harbors.find((h) => h.type === 'generic')!;
    s.players.p1.pieces.settlements.push(h21.v1, h31.v1);
    const rates = getMaritimeRates(s, 'p1');
    expect(rates[h21.type as Resource]).toBe(2);
    for (const r of RESOURCES) {
      if (r !== h21.type) expect(rates[r]).toBe(3);
    }

    // No gifting / free trades (0-for-1 or 1-for-0) and no same-resource trades
    giveRes(s, 'p1', { lumber: 2, wool: 1 });
    giveRes(s, 'p2', { brick: 1, lumber: 1 });
    giveRes(s, 'p3', { brick: 1 });
    const giftTake = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: {},
      get: { brick: 1 },
    });
    expect('error' in giftTake).toBe(true);

    const giftGive = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 1 },
      get: {},
    });
    expect('error' in giftGive).toBe(true);

    const sameItem = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 2 },
      get: { lumber: 1 },
    });
    expect('error' in sameItem).toBe(true);

    const sameOverlapGet = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 1 },
      get: { lumber: 1, brick: 1 },
    });
    expect('error' in sameOverlapGet).toBe(true);

    const sameOverlapGive = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 1, wool: 1 },
      get: { lumber: 1 },
    });
    expect('error' in sameOverlapGive).toBe(true);

    const selfMaritime = applyAction(s, 'p1', {
      type: 'maritimeTrade',
      giveResource: 'lumber',
      giveAmount: 2,
      getResource: 'lumber',
    });
    expect('error' in selfMaritime).toBe(true);

    // Trade offer + simultaneous accept race
    const offered = applyAction(s, 'p1', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 2 },
      get: { brick: 1 },
    });
    if (!('state' in offered)) throw new Error(offered.error);
    s = offered.state;
    const offerId = s.tradeOffers[0].id;

    // p2 accepts first
    const acc1 = applyAction(s, 'p2', { type: 'acceptTrade', offerId });
    expect('state' in acc1).toBe(true);
    if (!('state' in acc1)) return;
    // p3 tries to accept same offer -> rejected cleanly
    const acc2 = applyAction(acc1.state, 'p3', { type: 'acceptTrade', offerId });
    expect('error' in acc2).toBe(true);
  });

  it('handles Special Building Phase order (3 seats clockwise, 4+ players only), no-trade, sub-options, piece limits, and own-turn win check', () => {
    // Under 4 players -> SBP is disabled and endTurn goes straight to next player's roll
    let s3 = completeSetup(makeStartedGame(3, true));
    expect(s3.settings.sbpEnabled).toBe(false);
    s3.settings.sbpEnabled = true; // even if toggled somehow, < 4 players must not enter SBP
    s3.phase = 'main';
    s3.turnIndex = 0;
    const end3 = applyAction(s3, 'p1', { type: 'endTurn' });
    if (!('state' in end3)) throw new Error(end3.error);
    expect(end3.state.phase).toBe('roll');
    expect(end3.state.turnIndex).toBe(1);

    // 6-player game: p1 ends turn -> ONLY paired player 3 seats clockwise (p4) gets SBP!
    let s = completeSetup(makeStartedGame(6, true));
    s.phase = 'main';
    s.turnIndex = 0; // p1
    s.turnNumber = 2;

    // Give p4 (index (0 + 3) % 6 = 3) enough for a settlement, a city, and a pre-bought Knight + VP
    giveRes(s, 'p4', { lumber: 1, brick: 1, wool: 1, grain: 3, ore: 3 });
    s.players.p4.devCards.push({ id: 'k-sbp', type: 'knight', boughtTurn: 1 });
    s.players.p4.devCards.push({ id: 'vp-sbp', type: 'vp', boughtTurn: 1 });

    const end = applyAction(s, 'p1', { type: 'endTurn' });
    if (!('state' in end)) throw new Error(end.error);
    s = end.state;
    expect(s.phase).toBe('sbp');
    expect(s.sbpQueue).toEqual(['p4']);
    expect(s.sbpQueue[s.sbpIndex]).toBe('p4');

    // Non-paired player p2 cannot act during p4's SBP window
    expect('error' in applyAction(s, 'p2', { type: 'passSbp' })).toBe(true);

    // Player trading always blocked in SBP; maritime trade blocked when sbpAllowMaritime = false
    const noTrade = applyAction(s, 'p4', {
      type: 'offerTrade',
      toPlayerIds: null,
      give: { lumber: 1 },
      get: { ore: 1 },
    });
    expect('error' in noTrade).toBe(true);
    s.settings.sbpAllowMaritime = false;
    const noMar = applyAction(s, 'p4', {
      type: 'maritimeTrade',
      giveResource: 'lumber',
      giveAmount: 4,
      getResource: 'ore',
    });
    expect('error' in noMar).toBe(true);
    s.settings.sbpAllowMaritime = true;

    // Play dev card allowed when sbpAllowPlayDevCards = true
    expect(canAffordAnySbpAction(s, 'p4')).toBe(true);
    s.settings.sbpAllowPlayDevCards = false;
    const blockedDev = applyAction(s, 'p4', { type: 'playKnight' });
    expect('error' in blockedDev).toBe(true);
    s.settings.sbpAllowPlayDevCards = true;

    // City upgrade returns settlement to supply and gives VP; reaching targetVP during SBP does NOT win yet!
    s.settings.targetVP = 4; // p4 has 2 settlements + 1 hidden VP = 3 -> upgrading to city puts p4 at 4 VP!
    const p4Vert = s.players.p4.pieces.settlements[0];
    const cityRes = applyAction(s, 'p4', { type: 'buildCity', vertexId: p4Vert });
    if (!('state' in cityRes)) throw new Error(cityRes.error);
    s = cityRes.state;
    expect(s.players.p4.pieces.settlements.length).toBe(1); // returned 1
    expect(s.players.p4.pieces.cities.length).toBe(1);
    expect(computePublicVP(s, 'p4')).toBe(3);
    expect(computeTotalVP(s, 'p4')).toBe(4);
    expect(s.phase).toBe('sbp'); // NOT gameover during SBP!
    expect(s.winnerId).toBeNull();

    // p4 passes SBP -> p2's turn starts (roll phase, NOT gameover yet)
    const passP4 = applyAction(s, 'p4', { type: 'passSbp' });
    if (!('state' in passP4)) throw new Error(passP4.error);
    s = passP4.state;
    expect(s.phase).toBe('roll');
    expect(s.turnIndex).toBe(1); // p2
    expect(s.winnerId).toBeNull();

    // Advance p2 and p3 (without 7-rolls) until p4's own normal turn starts -> wins immediately!
    const safeRoll = { rollDice: () => ({ d1: 2, d2: 3, seed: 's-safe', rollId: 'r-safe' }) };
    for (const activeP of ['p2', 'p3']) {
      const rl = applyAction(s, activeP, { type: 'rollDice' }, safeRoll);
      if (!('state' in rl)) throw new Error(rl.error);
      s = rl.state;
      const ed = applyAction(s, activeP, { type: 'endTurn' });
      if (!('state' in ed)) throw new Error(ed.error);
      s = ed.state;
      if (s.phase === 'sbp') {
        const pairedId = s.sbpQueue[s.sbpIndex];
        const ps = applyAction(s, pairedId, { type: 'passSbp' });
        if (!('state' in ps)) throw new Error(ps.error);
        s = ps.state;
      }
    }
    expect(s.phase).toBe('gameover');
    expect(s.winnerId).toBe('p4');
  });

  it('supports an 8-player game with 8 distinct colors through full setup', () => {
    const s = completeSetup(makeStartedGame(8, false));
    expect(s.phase).toBe('roll');
    expect(s.turnOrder.length).toBe(8);
    const colors = new Set<string>();
    for (const pId of s.turnOrder) {
      const p = s.players[pId];
      expect(p.pieces.settlements.length).toBe(2);
      expect(p.pieces.roads.length).toBe(2);
      colors.add(p.color);
    }
    expect(colors.size).toBe(8);
    expect(PLAYER_COLORS.length).toBe(10);
  });

  it('decides turn order via dice roll-off with tie-breakers and clockwise rotation', () => {
    const settings = createDefaultSettings('order-roll-seed', 4);
    const lobby = createLobbyState(settings);
    const ids = ['p1', 'p2', 'p3', 'p4'];
    ids.forEach((id, i) => {
      lobby.players[id] = createPlayerState(id, i, `Player ${i + 1}`, PLAYER_COLORS[i], i === 0);
    });

    // 1-player solo game skips order_roll directly into setup
    const soloLobby = createLobbyState(settings);
    soloLobby.players.p1 = createPlayerState('p1', 0, 'Solo', 'red', true);
    const soloStarted = startGameState(soloLobby, ['p1'], 'solo-deck', 0, true);
    expect(soloStarted.state.phase).toBe('setup');
    expect(soloStarted.state.orderRoll).toBeNull();

    // 4-player game with useOrderRoll = true begins in order_roll
    let s = startGameState(lobby, ids, 'order-deck', 0, true).state;
    expect(s.phase).toBe('order_roll');
    expect(s.orderRoll?.round).toBe(1);
    expect(getActivePlayerId(s)).toBe('p1');

    // Non-active player or non-roll actions are rejected
    expect('error' in applyAction(s, 'p2', { type: 'rollDice' })).toBe(true);
    expect('error' in applyAction(s, 'p1', { type: 'endTurn' })).toBe(true);

    // Helper to roll specific dice total via deterministic RNG
    const rollAs = (pId: string, d1: number, d2: number) => {
      const res = applyAction(
        s,
        pId,
        { type: 'rollDice' },
        { rollDice: () => ({ d1, d2, seed: `s-${pId}-${d1}-${d2}`, rollId: `r-${pId}-${d1}-${d2}` }) },
      );
      if (!('state' in res)) throw new Error(res.error);
      s = res.state;
      return res.events;
    };

    // Round 1: p1=6, p2=10, p3=7, p4=10 -> tie between p2 and p4 at 10
    rollAs('p1', 2, 4);
    rollAs('p2', 4, 6);
    rollAs('p3', 3, 4);
    const r1LastEvents = rollAs('p4', 5, 5);
    expect(s.phase).toBe('order_roll');
    expect(s.orderRoll?.round).toBe(2);
    expect(s.orderRoll?.contenders).toEqual(['p2', 'p4']);
    expect(s.orderRoll?.lastTiedTotal).toBe(10);
    expect(r1LastEvents[0]).toMatchObject({
      type: 'orderDiceRolled',
      playerId: 'p4',
      round: 1,
      tieBreakerContenders: ['p2', 'p4'],
    });
    expect(getActivePlayerId(s)).toBe('p2');

    // Round 2 tie-breaker: p2=5, p4=11 -> p4 wins with 11 -> clockwise from p4: p4, p1, p2, p3
    rollAs('p2', 2, 3);
    const r2LastEvents = rollAs('p4', 5, 6);
    expect(s.phase).toBe('setup');
    expect(s.orderRoll).toBeNull();
    expect(s.turnOrder).toEqual(['p4', 'p1', 'p2', 'p3']);
    expect(s.setup?.orderIndex).toBe(0);
    expect(getActivePlayerId(s)).toBe('p4');
    expect(r2LastEvents[0]).toMatchObject({
      type: 'orderDiceRolled',
      playerId: 'p4',
      round: 2,
      winnerId: 'p4',
      winningTotal: 11,
      finalTurnOrder: ['p4', 'p1', 'p2', 'p3'],
    });
  });

  it('playing Monopoly auto-collects pendingClaims for all players immediately before sweeping hands', () => {
    let s = completeSetup(makeStartedGame(3, false));
    for (const p of Object.values(s.players)) {
      p.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.pendingClaims = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.pendingClaimSources = {};
    }
    s.bank = { lumber: 24, brick: 24, wool: 24, grain: 24, ore: 24 };
    s.phase = 'main';
    s.turnIndex = 0;
    s.turnNumber = 2;

    s.players.p1.devCards.push({ id: 'mono1', type: 'monopoly', boughtTurn: 1 });
    s.players.p1.pendingClaims.lumber = 1;
    s.players.p1.pendingClaimSources = { h_lumber: { lumber: 1 } };
    s.bank.lumber -= 1;

    giveRes(s, 'p2', { ore: 1 });
    s.players.p2.pendingClaims.ore = 2;
    s.players.p2.pendingClaims.grain = 1;
    s.players.p2.pendingClaimSources = {
      h_ore: { ore: 2 },
      h_grain: { grain: 1 },
    };
    s.bank.ore -= 2;
    s.bank.grain -= 1;

    const monoRes = applyAction(s, 'p1', { type: 'playMonopoly', resource: 'ore' });
    if (!('state' in monoRes)) throw new Error(monoRes.error);
    s = monoRes.state;

    const claimedEvents = monoRes.events.filter((e) => e.type === 'resourceClaimed');
    expect(claimedEvents).toEqual([
      { type: 'resourceClaimed', playerId: 'p1', resource: 'lumber', amount: 1, auto: true },
      { type: 'resourceClaimed', playerId: 'p2', resource: 'grain', amount: 1, auto: true },
      { type: 'resourceClaimed', playerId: 'p2', resource: 'ore', amount: 2, auto: true },
    ]);

    expect(s.players.p1.resources.lumber).toBe(1);
    expect(s.players.p1.resources.ore).toBe(3);
    expect(s.players.p2.resources.ore).toBe(0);
    expect(s.players.p2.resources.grain).toBe(1);

    for (const p of Object.values(s.players)) {
      expect(p.pendingClaims).toEqual({ lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
      expect(p.pendingClaimSources).toEqual({});
    }

    for (const r of RESOURCES) {
      const total =
        s.bank[r] +
        Object.values(s.players).reduce(
          (sum, p) => sum + p.resources[r] + p.pendingClaims[r],
          0,
        );
      expect(total).toBe(24);
    }
  });

  it('playing Knight auto-collects pendingClaims for all players immediately before robber move and steal', () => {
    let s = completeSetup(makeStartedGame(3, false));
    for (const p of Object.values(s.players)) {
      p.pieces = { settlements: [], cities: [], roads: [] };
      p.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.pendingClaims = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
      p.pendingClaimSources = {};
    }
    s.bank = { lumber: 24, brick: 24, wool: 24, grain: 24, ore: 24 };
    s.phase = 'main';
    s.turnIndex = 0;
    s.turnNumber = 2;

    const targetHex = s.board.hexOrder.find((id) => id !== s.robberHexId)!;
    const targetVert = s.board.hexToVertices[targetHex][0];
    s.players.p2.pieces.settlements.push(targetVert);

    // p2 has 0 in hand and 2 wool in pendingClaims; p3 has 1 brick in pendingClaims
    s.players.p2.pendingClaims.wool = 2;
    s.players.p2.pendingClaimSources = { [targetHex]: { wool: 2 } };
    s.bank.wool -= 2;
    s.players.p3.pendingClaims.brick = 1;
    s.players.p3.pendingClaimSources = { h_brick: { brick: 1 } };
    s.bank.brick -= 1;

    s.players.p1.devCards.push({ id: 'kn1', type: 'knight', boughtTurn: 1 });
    const knRes = applyAction(s, 'p1', { type: 'playKnight' });
    if (!('state' in knRes)) throw new Error(knRes.error);
    s = knRes.state;

    const claimedEvents = knRes.events.filter((e) => e.type === 'resourceClaimed');
    expect(claimedEvents).toEqual([
      { type: 'resourceClaimed', playerId: 'p2', resource: 'wool', amount: 2, auto: true },
      { type: 'resourceClaimed', playerId: 'p3', resource: 'brick', amount: 1, auto: true },
    ]);
    expect(s.players.p2.resources.wool).toBe(2);
    expect(s.players.p3.resources.brick).toBe(1);
    for (const p of Object.values(s.players)) {
      expect(p.pendingClaims).toEqual({ lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
      expect(p.pendingClaimSources).toEqual({});
    }

    const moveRes = applyAction(s, 'p1', { type: 'moveRobber', hexId: targetHex });
    if (!('state' in moveRes)) throw new Error(moveRes.error);
    s = moveRes.state;

    expect(s.phase).toBe('robber_steal');
    expect(s.robberCandidates).toEqual(['p2']);

    const stealRes = applyAction(s, 'p1', { type: 'stealCard', victimId: 'p2' }, {
      pickIndex: () => 0,
    });
    if (!('state' in stealRes)) throw new Error(stealRes.error);
    s = stealRes.state;

    expect(s.phase).toBe('main');
    expect(s.players.p1.resources.wool).toBe(1);
    expect(s.players.p2.resources.wool).toBe(1);

    for (const r of RESOURCES) {
      const total =
        s.bank[r] +
        Object.values(s.players).reduce(
          (sum, p) => sum + p.resources[r] + p.pendingClaims[r],
          0,
        );
      expect(total).toBe(24);
    }
  });

  it('supports standard 4-player board with 19 hexes, 9 harbors, 19 bank stock, and 25 dev cards', () => {
    const settings = createDefaultSettings('std-rules-seed', 3);
    settings.boardSize = 'standard';
    const lobby = createLobbyState(settings);
    expect(lobby.board.size).toBe('standard');
    expect(lobby.board.hexOrder.length).toBe(19);
    expect(lobby.board.harbors.length).toBe(9);
    for (const r of RESOURCES) {
      expect(lobby.bank[r]).toBe(STANDARD_BANK_INITIAL_COUNT);
    }

    const order: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = `p${i + 1}`;
      lobby.players[id] = createPlayerState(id, i, `Player ${i + 1}`, PLAYER_COLORS[i], i === 0);
      order.push(id);
    }

    const started = startGameState(lobby, order, 'std-deck-seed', 0).state;
    expect(started.settings.boardSize).toBe('standard');
    expect(started.board.hexOrder.length).toBe(19);
    expect(started.devDeck.length).toBe(25);
    const counts: Record<DevCardType, number> = {
      knight: 0,
      vp: 0,
      roadBuilding: 0,
      yearOfPlenty: 0,
      monopoly: 0,
    };
    for (const card of started.devDeck) counts[card]++;
    expect(counts).toEqual(STANDARD_DEV_DECK_COMPOSITION);
    for (const r of RESOURCES) {
      expect(started.bank[r]).toBe(STANDARD_BANK_INITIAL_COUNT);
    }

    const postSetup = completeSetup(started);
    expect(postSetup.phase).toBe('roll');
    const rollRes = applyAction(postSetup, postSetup.turnOrder[0], { type: 'rollDice' }, {
      rollDice: () => ({ d1: 3, d2: 4, seed: 's1', rollId: 'r1' }),
    });
    expect('state' in rollRes).toBe(true);
  });

  it('auto-upgrades standard board to large in startGameState when more than 4 players start', () => {
    const settings = createDefaultSettings('std-upgrade-seed', 3);
    settings.boardSize = 'standard';
    const lobby = createLobbyState(settings);
    const order: string[] = [];
    for (let i = 0; i < 5; i++) {
      const id = `p${i + 1}`;
      lobby.players[id] = createPlayerState(id, i, `Player ${i + 1}`, PLAYER_COLORS[i], i === 0);
      order.push(id);
    }

    const started = startGameState(lobby, order, 'deck-upgrade-seed', 0).state;
    expect(started.settings.boardSize).toBe('large');
    expect(started.board.size).toBe('large');
    expect(started.board.hexOrder.length).toBe(30);
    expect(started.devDeck.length).toBe(34);
    for (const r of RESOURCES) {
      expect(started.bank[r]).toBe(24);
    }
  });

  it('plans multi-card and 4:1 maritime trades even when player owns a 2:1 port', () => {
    const rates: Record<Resource, number[]> = {
      lumber: [2, 4],
      brick: [4],
      wool: [4],
      grain: [4],
      ore: [4],
    };
    const hand = { lumber: 8, brick: 4, wool: 0, grain: 0, ore: 0 };
    const bank = { lumber: 19, brick: 19, wool: 19, grain: 19, ore: 19 };

    // 4 lumber for 1 ore using 4:1 even with 2:1 lumber port
    const fourToOne = planMaritimeTrade(
      { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 },
      rates,
      hand,
      bank,
    );
    expect(fourToOne).toEqual({
      ok: true,
      trades: [{ giveResource: 'lumber', giveAmount: 4, getResource: 'ore' }],
    });

    // 4 lumber for 2 ore using two 2:1 port trades
    const twoToOneBundle = planMaritimeTrade(
      { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      rates,
      hand,
      bank,
    );
    expect(twoToOneBundle).toEqual({
      ok: true,
      trades: [
        { giveResource: 'lumber', giveAmount: 2, getResource: 'ore' },
        { giveResource: 'lumber', giveAmount: 2, getResource: 'ore' },
      ],
    });

    // 6 lumber for 2 ore (2:1 + 4:1)
    const mixedRates = planMaritimeTrade(
      { lumber: 6, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      rates,
      hand,
      bank,
    );
    expect(mixedRates.ok).toBe(true);
    if (mixedRates.ok) {
      expect(mixedRates.trades.length).toBe(2);
      expect(mixedRates.trades.reduce((sum, t) => sum + t.giveAmount, 0)).toBe(6);
    }

    // Mixed give resources (2 lumber + 4 brick -> 1 ore + 1 grain)
    const multiRes = planMaritimeTrade(
      { lumber: 2, brick: 4, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 1, ore: 1 },
      rates,
      hand,
      bank,
    );
    expect(multiRes.ok).toBe(true);
    if (multiRes.ok) {
      expect(multiRes.trades.length).toBe(2);
    }

    // Impossible trade: 3 lumber for 1 ore when rates are [2, 4]
    const badRatio = planMaritimeTrade(
      { lumber: 3, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 },
      rates,
      hand,
      bank,
    );
    expect(badRatio.ok).toBe(false);

    // Same-resource overlap rejected
    const overlap = planMaritimeTrade(
      { lumber: 2, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 0 },
      rates,
      hand,
      bank,
    );
    expect(overlap.ok).toBe(false);

    // Insufficient bank stock rejected
    const emptyBank = planMaritimeTrade(
      { lumber: 2, brick: 0, wool: 0, grain: 0, ore: 0 },
      { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 },
      rates,
      hand,
      { ...bank, ore: 0 },
    );
    expect(emptyBank.ok).toBe(false);
  });
});
