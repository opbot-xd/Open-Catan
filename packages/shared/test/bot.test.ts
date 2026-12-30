import { describe, expect, it } from 'vitest';
import {
  applyAction,
  chooseSmartBotAction,
  createBotMemory,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  createRng,
  getActivePlayerId,
  getLegalCityVertices,
  getLegalSettlementVertices,
  PLAYER_COLORS,
  redactState,
  startGameState,
  sumResources,
  type BotMemory,
  type GameState,
} from '../src/index.js';
import { getVertexInfo } from '../src/bot/scoring.js';

function makeTestGame(seed = 'bot-unit-1', playerCount = 4, boardSize: 'standard' | 'large' = 'standard'): GameState {
  const settings = createDefaultSettings(seed, 3);
  settings.boardSize = boardSize;
  const lobby = createLobbyState(settings);
  const ids: string[] = [];
  for (let i = 0; i < playerCount; i++) {
    const id = `bot_${i + 1}`;
    ids.push(id);
    lobby.players[id] = createPlayerState(id, i, `Bot ${i + 1}`, PLAYER_COLORS[i], i === 0, i > 0);
  }
  return startGameState(lobby, ids, `${seed}-deck`, 0, false).state;
}

describe('Smart Catan Bot AI (@catan/shared/bot)', () => {
  it('picks high-pip diverse settlements during setup and complements Round 1 in Round 2', () => {
    const state = makeTestGame('setup-smart-1', 4, 'standard');
    const p1 = state.turnOrder[0];

    const act1 = chooseSmartBotAction(redactState(state, p1), p1);
    expect(act1?.type).toBe('placeSetupSettlement');
    if (act1?.type !== 'placeSetupSettlement') return;

    const info1 = getVertexInfo(state.board, act1.vertexId);
    const legal1 = getLegalSettlementVertices(state, p1, true);
    const maxPipsOnBoard = Math.max(...legal1.map((v) => getVertexInfo(state.board, v).totalPips));
    // Smart bot picks near the very top pip spots on the board
    expect(info1.totalPips).toBeGreaterThanOrEqual(maxPipsOnBoard - 2);
    expect(info1.distinctResources.size).toBeGreaterThanOrEqual(2);
  });

  it('never places the robber on its own hex when an opponent hex is available and targets the leader', () => {
    let state = makeTestGame('robber-smart-1', 4, 'standard');
    const [b1, b2, b3, b4] = state.turnOrder;
    const rng = createRng('robber-sim');
    // Fast-forward setup with smart bot decisions
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act, {
        pickIndex: (n) => Math.floor(rng() * n),
      });
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Make b3 the clear leader (8 VP) with cards in hand
    state.players[b3].pieces.cities = [...state.players[b3].pieces.settlements];
    state.players[b3].pieces.settlements = [];
    state.longestRoadHolder = b3;
    state.longestRoadLength = 6;
    state.largestArmyHolder = b3;
    state.largestArmyCount = 3;
    state.players[b3].resources.ore = 2;
    state.players[b3].resources.grain = 2;

    // Make b1 enter robber_move
    state.turnIndex = 0;
    state.phase = 'robber_move';
    state.returnPhase = 'main';

    const act = chooseSmartBotAction(redactState(state, b1), b1);
    expect(act?.type).toBe('moveRobber');
    if (act?.type !== 'moveRobber') return;

    // Must not block b1's own settlements/cities
    const b1Verts = new Set([...state.players[b1].pieces.settlements, ...state.players[b1].pieces.cities]);
    const touchesSelf = (state.board.hexToVertices[act.hexId] ?? []).some((v) => b1Verts.has(v));
    expect(touchesSelf).toBe(false);

    // Must touch an opponent (preferably leader b3)
    const b3Verts = new Set([...state.players[b3].pieces.settlements, ...state.players[b3].pieces.cities]);
    const touchesLeader = (state.board.hexToVertices[act.hexId] ?? []).some((v) => b3Verts.has(v));
    expect(touchesLeader).toBe(true);

    // Steal choice prefers leader b3 over low-VP b2
    state.phase = 'robber_steal';
    state.robberCandidates = [b2, b3, b4];
    const stealAct = chooseSmartBotAction(redactState(state, b1), b1);
    expect(stealAct).toEqual({ type: 'stealCard', victimId: b3 });
  });

  it('discards intelligently by preserving resources needed for a City', () => {
    let state = makeTestGame('discard-smart-1', 3, 'standard');
    const [b1] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Give b1 3 ore, 2 grain (exact city!) + 5 excess wool (total 10 -> discard 5)
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 5, grain: 2, ore: 3 };
    state.phase = 'discard';
    state.discardRequired = { [b1]: 5 };

    const act = chooseSmartBotAction(redactState(state, b1), b1);
    expect(act?.type).toBe('discardCards');
    if (act?.type !== 'discardCards') return;
    expect(sumResources(act.resources)).toBe(5);
    // Should discard all 5 excess wool and keep the exact 3 ore + 2 grain for a City!
    expect(act.resources.wool).toBe(5);
    expect(act.resources.ore ?? 0).toBe(0);
    expect(act.resources.grain ?? 0).toBe(0);
  });

  it('immediately takes a winning build or winning Knight for Largest Army', () => {
    let state = makeTestGame('win-smart-1', 3, 'standard');
    const [b1] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Put b1 at 9 VP (2 settlements + 2 LR + 2 LA + 3 VP cards = 9) with City resources
    state.turnIndex = 0;
    state.phase = 'main';
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;
    state.largestArmyHolder = b1;
    state.largestArmyCount = 3;
    state.players[b1].devCards = [
      { id: 'vp1', type: 'vp', boughtTurn: 1 },
      { id: 'vp2', type: 'vp', boughtTurn: 1 },
      { id: 'vp3', type: 'vp', boughtTurn: 1 },
    ];
    state.players[b1].resources = { lumber: 1, brick: 1, wool: 1, grain: 2, ore: 3 };

    const act = chooseSmartBotAction(redactState(state, b1), b1);
    expect(act?.type).toBe('buildCity');
    if (act?.type === 'buildCity') {
      expect(getLegalCityVertices(state, b1)).toContain(act.vertexId);
    }
  });

  it('uses public bank counts to choose the highest-yield Monopoly resource', () => {
    let state = makeTestGame('mono-smart-1', 4, 'standard');
    const [b1, b2, b3] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    state.turnIndex = 0;
    state.turnNumber = 5;
    state.phase = 'main';
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 0 };
    state.players[b1].devCards = [{ id: 'm1', type: 'monopoly', boughtTurn: 2 }];
    // Opponents hold 6 ore (reflected in reduced bank stock!)
    state.players[b2].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 3 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 3 };
    state.bank = { lumber: 19, brick: 19, wool: 19, grain: 17, ore: 13 };

    const act = chooseSmartBotAction(redactState(state, b1), b1);
    expect(act).toEqual({ type: 'playMonopoly', resource: 'ore' });
  });

  it('refuses kingmaking trades when proposer is 1 VP from winning, accepts helpful fair trades', () => {
    let state = makeTestGame('trade-smart-1', 3, 'standard');
    const [b1, b2] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    state.turnIndex = 0;
    state.phase = 'main';
    // b2 needs 1 ore to afford a City and has 3 surplus lumber
    state.players[b2].resources = { lumber: 3, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.tradeOffers = [
      {
        id: 'tr_1',
        fromPlayerId: b1,
        toPlayerIds: null,
        give: { ore: 1 },
        get: { lumber: 1 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 1,
      },
    ];

    // Normal game: b2 should accept 1 lumber for 1 ore (unlocks a City!)
    expect(chooseSmartBotAction(redactState(state, b2), b2)).toEqual({
      type: 'acceptTrade',
      offerId: 'tr_1',
    });

    // If b1 is at 9 VP (1 away from winning), b2 declines to prevent kingmaking!
    state.players[b1].pieces.cities = [...state.players[b1].pieces.settlements];
    state.players[b1].pieces.settlements = [];
    // Give b1 enough public VP to reach 9 (cities=4 + LR=2 + LA=2 + 1 extra settlement=1)
    const extraVert = getLegalSettlementVertices(state, b1, true)[0];
    state.players[b1].pieces.settlements.push(extraVert);
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;
    state.largestArmyHolder = b1;
    state.largestArmyCount = 3;

    expect(chooseSmartBotAction(redactState(state, b2), b2)).toEqual({
      type: 'declineTrade',
      offerId: 'tr_1',
    });
  });

  it('plays 5 complete 4-player games to gameover with zero illegal actions or stalls', () => {
    for (let g = 0; g < 5; g++) {
      let state = makeTestGame(`full-smart-${g}`, 4, g % 2 === 0 ? 'standard' : 'large');
      const rng = createRng(`full-smart-rng-${g}`);
      const memories = new Map<string, BotMemory>();
      for (const id of state.turnOrder) memories.set(id, createBotMemory());

      let steps = 0;
      while (state.phase !== 'gameover') {
        expect(steps++).toBeLessThan(6000);

        let acted = false;
        for (const pId of state.turnOrder) {
          const act = chooseSmartBotAction(redactState(state, pId), pId, memories.get(pId)!);
          if (!act) continue;
          const res = applyAction(state, pId, act, {
            rollDice: () => {
              const d1 = Math.floor(rng() * 6) + 1;
              const d2 = Math.floor(rng() * 6) + 1;
              return { d1, d2, seed: `s_${steps}`, rollId: `r_${steps}` };
            },
            pickIndex: (len) => Math.floor(rng() * len),
            nextId: () => `id_${steps}`,
          });
          if ('error' in res) {
            throw new Error(`Illegal bot action ${JSON.stringify(act)} in phase ${state.phase}: ${res.error}`);
          }
          state = res.state;
          acted = true;
          break;
        }
        expect(acted).toBe(true);
      }

      expect(state.winnerId).toBeTruthy();
      expect(state.stats.totalTurns).toBeGreaterThan(0);
    }
  });

  it('decisively outperforms random bots in head-to-head 4-player games', () => {
    const GAMES = 12;
    let smartWins = 0;

    for (let g = 0; g < GAMES; g++) {
      let state = makeTestGame(`smart-vs-rand-${g}`, 4, 'standard');
      const rng = createRng(`svr-rng-${g}`);
      const smartId = state.turnOrder[0];
      const smartMem = createBotMemory();

      let steps = 0;
      while (state.phase !== 'gameover' && steps++ < 6000) {
        let acted = false;
        for (const pId of state.turnOrder) {
          let act = null;
          if (pId === smartId) {
            act = chooseSmartBotAction(redactState(state, pId), pId, smartMem);
          } else {
            // Simple baseline random opponent
            const view = redactState(state, pId);
            const self = view.self;
            if (!self) continue;
            if (state.phase === 'discard' && state.discardRequired[pId]) {
              const req = state.discardRequired[pId];
              const pool: Array<'lumber' | 'brick' | 'wool' | 'grain' | 'ore'> = [];
              for (const r of ['lumber', 'brick', 'wool', 'grain', 'ore'] as const) {
                for (let k = 0; k < self.resources[r]; k++) pool.push(r);
              }
              const chosen: Record<string, number> = {};
              for (let k = 0; k < req && pool.length > 0; k++) {
                const idx = Math.floor(rng() * pool.length);
                const r = pool.splice(idx, 1)[0];
                chosen[r] = (chosen[r] ?? 0) + 1;
              }
              act = { type: 'discardCards' as const, resources: chosen };
            } else if (state.phase === 'main' && state.tradeOffers.some((o) => o.fromPlayerId !== pId && !o.declinedBy.includes(pId) && (!o.toPlayerIds || o.toPlayerIds.includes(pId)))) {
              const offer = state.tradeOffers.find((o) => o.fromPlayerId !== pId && !o.declinedBy.includes(pId) && (!o.toPlayerIds || o.toPlayerIds.includes(pId)))!;
              act = { type: 'declineTrade' as const, offerId: offer.id };
            } else if (getActivePlayerId(state) === pId) {
              if (state.phase === 'setup' && state.setup) {
                if (state.setup.step === 'settlement') {
                  const legal = getLegalSettlementVertices(state, pId, true);
                  act = { type: 'placeSetupSettlement' as const, vertexId: legal[Math.floor(rng() * legal.length)] };
                } else {
                  const edges = state.board.vertexToEdges[state.setup.lastSettlementVertexId!] ?? [];
                  act = { type: 'placeSetupRoad' as const, edgeId: edges[Math.floor(rng() * edges.length)] };
                }
              } else if (state.phase === 'roll' || state.phase === 'order_roll') {
                act = { type: 'rollDice' as const };
              } else if (state.phase === 'robber_move') {
                const hexes = state.board.hexOrder.filter((h) => h !== state.robberHexId);
                act = { type: 'moveRobber' as const, hexId: hexes[Math.floor(rng() * hexes.length)] };
              } else if (state.phase === 'robber_steal') {
                act = { type: 'stealCard' as const, victimId: state.robberCandidates[0] };
              } else if (state.phase === 'main') {
                const cities = getLegalCityVertices(state, pId);
                const sets = getLegalSettlementVertices(state, pId, false);
                if (cities.length > 0 && self.resources.ore >= 3 && self.resources.grain >= 2) {
                  act = { type: 'buildCity' as const, vertexId: cities[0] };
                } else if (sets.length > 0 && self.resources.lumber >= 1 && self.resources.brick >= 1 && self.resources.wool >= 1 && self.resources.grain >= 1) {
                  act = { type: 'buildSettlement' as const, vertexId: sets[0] };
                } else {
                  act = { type: 'endTurn' as const };
                }
              } else if (state.phase === 'sbp') {
                act = { type: 'passSbp' as const };
              }
            }
          }

          if (!act) continue;
          const res = applyAction(state, pId, act, {
            rollDice: () => ({
              d1: Math.floor(rng() * 6) + 1,
              d2: Math.floor(rng() * 6) + 1,
              seed: `svr_${steps}`,
              rollId: `svr_${steps}`,
            }),
            pickIndex: (len) => Math.floor(rng() * len),
            nextId: () => `svr_${steps}`,
          });
          if ('error' in res) throw new Error(res.error);
          state = res.state;
          acted = true;
          break;
        }
        expect(acted).toBe(true);
      }

      if (state.winnerId === smartId) smartWins++;
    }

    // 1 smart bot vs 3 naive bots: random expectation is 25% (3/12); smart bot should dominate (>= 67%!)
    expect(smartWins).toBeGreaterThanOrEqual(8);
  });
});
