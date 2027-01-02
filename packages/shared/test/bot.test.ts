import { describe, expect, it } from 'vitest';
import {
  analyzeBoardForSetup,
  analyzeOpponentStealthThreats,
  applyAction,
  buildStrategyProfile,
  chooseSmartBotAction,
  computeOpponentThreat,
  createBotMemory,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  createRng,
  getActivePlayerId,
  getExpectedOpponentResource,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getProbOpponentHasResource,
  getUnseenDevCounts,
  isOpponentUnderTradeEmbargo,
  observeBotEvents,
  pickStrategicSetupRoad,
  PLAYER_COLORS,
  redactEvent,
  redactState,
  scoreStrategicOpeningEmpire,
  searchBestTurnPlan,
  selectSetupStrategy,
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
          for (const observerId of state.turnOrder) {
            observeBotEvents(
              memories.get(observerId)!.tracker,
              redactState(state, observerId),
              res.events.map((ev) => redactEvent(ev, observerId)),
            );
          }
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
          observeBotEvents(
            smartMem.tracker,
            redactState(state, smartId),
            res.events.map((ev) => redactEvent(ev, smartId)),
          );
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

  it('tracks exact opponent cards across production, builds, trades, Monopoly, and hidden steals', () => {
    let state = makeTestGame('tracker-exact-1', 3, 'standard');
    const [b1, b2, b3] = state.turnOrder;
    const mem1 = createBotMemory();

    // Run setup and feed redacted events to b1's tracker
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
      observeBotEvents(
        mem1.tracker,
        redactState(state, b1),
        res.events.map((ev) => redactEvent(ev, b1)),
      );
    }

    // After setup (zero hidden steals/discards yet), b1's belief for b2 & b3 must be 100% EXACT!
    for (const oppId of [b2, b3]) {
      for (const r of ['lumber', 'brick', 'wool', 'grain', 'ore'] as const) {
        expect(getExpectedOpponentResource(mem1.tracker, oppId, r)).toBeCloseTo(
          state.players[oppId].resources[r],
          5,
        );
      }
    }

    // Simulate b2 gaining 2 ore via claim, b3 holding 3 wool, then hidden steal from b2 -> b3!
    state.players[b2].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 };
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.bank = { lumber: 19, brick: 19, wool: 16, grain: 17, ore: 15 };
    mem1.tracker.beliefs[b2].expected = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    mem1.tracker.beliefs[b2].min = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    mem1.tracker.beliefs[b2].max = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    mem1.tracker.beliefs[b3].expected = { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 };
    mem1.tracker.beliefs[b3].min = { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 };
    mem1.tracker.beliefs[b3].max = { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 };

    // Third-party hidden steal from b2 (who ONLY has ore) to b3 -> tracker deduces 100% that b3 gained 1 ore!
    state.players[b2].resources.ore = 1;
    state.players[b3].resources.ore = 1;
    state.stateVersion++;
    observeBotEvents(mem1.tracker, redactState(state, b1), [
      redactEvent({ type: 'cardStolen', thiefId: b3, victimId: b2, resource: 'ore' }, b1),
    ]);
    expect(getExpectedOpponentResource(mem1.tracker, b2, 'ore')).toBeCloseTo(1, 5);
    expect(getExpectedOpponentResource(mem1.tracker, b3, 'ore')).toBeCloseTo(1, 5);
    expect(getProbOpponentHasResource(mem1.tracker, b3, 'ore')).toBe(1);
    expect(getProbOpponentHasResource(mem1.tracker, b2, 'wool')).toBe(0);
  });

  it('uses remembered opponent hands to steal from the opponent guaranteed to hold the exact needed card', () => {
    let state = makeTestGame('steal-memory-1', 3, 'standard');
    const [b1, b2, b3] = state.turnOrder;
    const mem1 = createBotMemory();

    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // b1 needs 1 ore for a City (has 2 ore, 2 grain).
    // b2 and b3 have identical VP, but tracker remembers b2 holds ONLY 2 ore, while b3 holds ONLY 3 wool!
    state.turnIndex = 0;
    state.phase = 'robber_steal';
    state.returnPhase = 'main';
    state.robberCandidates = [b2, b3];
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.players[b2].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 };
    state.bank = { lumber: 19, brick: 19, wool: 16, grain: 17, ore: 15 };

    mem1.tracker.beliefs[b2] = {
      expected: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      min: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      max: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      unplayedDevTurns: [],
    };
    mem1.tracker.beliefs[b3] = {
      expected: { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 },
      min: { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 },
      max: { lumber: 0, brick: 0, wool: 3, grain: 0, ore: 0 },
      unplayedDevTurns: [],
    };

    const act = chooseSmartBotAction(redactState(state, b1), b1, mem1);
    expect(act).toEqual({ type: 'stealCard', victimId: b2 });
  });

  it('uses multi-step turn search to plan Maritime Trade -> Winning City instead of suboptimal greedy plays', () => {
    let state = makeTestGame('beam-combo-1', 3, 'standard');
    const [b1] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Put b1 at 9 VP (1 VP from winning!), with 4 lumber, 1 brick, 2 grain, 2 ore (NO direct city yet!)
    // Naive greedy would spend lumber+brick on a road, breaking the 4:1 lumber -> ore trade for the winning City!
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
    state.players[b1].resources = { lumber: 4, brick: 1, wool: 0, grain: 2, ore: 2 };

    const plan = searchBestTurnPlan(redactState(state, b1), b1, new Set());
    expect(plan.isWinningLine).toBe(true);
    expect(plan.action).toEqual({
      type: 'maritimeTrade',
      giveResource: 'lumber',
      giveAmount: 4,
      getResource: 'ore',
    });
  });

  it('targets player trade offers specifically to opponents remembered to hold the needed card', () => {
    let state = makeTestGame('trade-target-1', 3, 'standard');
    const [b1, b2, b3] = state.turnOrder;
    const mem1 = createBotMemory();

    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // b1 needs 1 ore for City (has 2 ore, 2 grain, 2 lumber; can't maritime trade 4:1)
    // b2 has 0 ore (only brick); b3 is remembered to hold 2 ore!
    state.turnIndex = 0;
    state.phase = 'main';
    state.players[b1].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.players[b2].resources = { lumber: 0, brick: 2, wool: 0, grain: 0, ore: 0 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.bank = { lumber: 17, brick: 17, wool: 19, grain: 17, ore: 15 };

    mem1.tracker.beliefs[b2] = {
      expected: { lumber: 0, brick: 2, wool: 0, grain: 0, ore: 0 },
      min: { lumber: 0, brick: 2, wool: 0, grain: 0, ore: 0 },
      max: { lumber: 0, brick: 2, wool: 0, grain: 0, ore: 0 },
      unplayedDevTurns: [],
    };
    mem1.tracker.beliefs[b3] = {
      expected: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      min: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      max: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 },
      unplayedDevTurns: [],
    };

    const act = chooseSmartBotAction(redactState(state, b1), b1, mem1);
    expect(act?.type).toBe('offerTrade');
    if (act?.type === 'offerTrade') {
      expect(act.get).toEqual({ ore: 1 });
      expect(act.toPlayerIds).toEqual([b3]);
    }
  });

  it('strictly refuses ANY incoming trade from a player at 7+ VP (even 3:1 sweet offers) or 6 VP with hidden VP cards, and never proposes trades to them', () => {
    let state = makeTestGame('embargo-7vp-1', 3, 'standard');
    const [b1, b2, b3] = state.turnOrder;
    const mem2 = createBotMemory();
    const mem1 = createBotMemory();

    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Put b1 at EXACTLY 7 public VP (2 cities=4 + 1 settlement=1 + Longest Road=2 = 7 VP)
    state.turnIndex = 0;
    state.turnNumber = 10;
    state.phase = 'main';
    state.players[b1].pieces.cities = [...state.players[b1].pieces.settlements];
    state.players[b1].pieces.settlements = [getLegalSettlementVertices(state, b1, true)[0]];
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;

    // Give b1 an outrageously sweet 3:1 offer (3 ore for 1 lumber!) to tempt b2 (who wants ore for a City!)
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 3 };
    state.players[b2].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 0 };
    state.tradeOffers = [
      {
        id: 'sweet_7vp',
        fromPlayerId: b1,
        toPlayerIds: null,
        give: { ore: 3 },
        get: { lumber: 1 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 10,
      },
    ];

    // Even for 3:1 ore, b2 MUST STRICTLY DECLINE because b1 is on 7 VP!
    expect(chooseSmartBotAction(redactState(state, b2), b2, mem2)).toEqual({
      type: 'declineTrade',
      offerId: 'sweet_7vp',
    });

    // Now drop b1 to 6 public VP (remove extra settlement), but give b1 2 old unplayed dev cards (bought turn 1 -> est >= 7 VP!)
    state.players[b1].pieces.settlements = [];
    state.players[b1].devCards = [
      { id: 'd1', type: 'knight', boughtTurn: 1 },
      { id: 'd2', type: 'vp', boughtTurn: 1 },
    ];
    mem2.tracker.beliefs[b1] = {
      expected: { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 3 },
      min: { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 3 },
      max: { lumber: 0, brick: 0, wool: 0, grain: 2, ore: 3 },
      unplayedDevTurns: [1, 1],
    };
    expect(chooseSmartBotAction(redactState(state, b2), b2, mem2)).toEqual({
      type: 'declineTrade',
      offerId: 'sweet_7vp',
    });

    // Also verify outgoing trades NEVER target a 7+ VP player (even if they hold the exact card we want!)
    state.turnIndex = 1; // b2's turn
    state.tradeOffers = [];
    state.players[b1].pieces.settlements = [getLegalSettlementVertices(state, b1, true)[0]]; // back to 7 public VP
    state.players[b2].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    mem1.tracker.beliefs[b1] = {
      expected: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 3 },
      min: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 3 },
      max: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 3 },
      unplayedDevTurns: [],
    };
    const b2Action = chooseSmartBotAction(redactState(state, b2), b2, mem1);
    expect(b2Action?.type).not.toBe('offerTrade');
  });

  it('blocks trades that let a 6 VP opponent immediately build to 7 VP and declines deals dominated by own harbor', () => {
    let state = makeTestGame('clever-trade-2', 3, 'standard');
    const [b1, b2] = state.turnOrder;
    const mem2 = createBotMemory();

    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Put b1 at 6 public VP (2 settlements=2 + 2 cities? No: 2 settlements=2 + LR=2 + LA=2 = 6 VP)
    // and tracker knows b1 holds { ore: 3, grain: 1, lumber: 1 } -> asking for 1 grain completes a City -> 7 VP!
    state.turnIndex = 0;
    state.turnNumber = 8;
    state.phase = 'main';
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;
    state.largestArmyHolder = b1;
    state.largestArmyCount = 3;
    state.players[b1].resources = { lumber: 1, brick: 0, wool: 0, grain: 1, ore: 3 };
    state.players[b2].resources = { lumber: 0, brick: 1, wool: 1, grain: 2, ore: 0 };
    mem2.tracker.beliefs[b1] = {
      expected: { lumber: 1, brick: 0, wool: 0, grain: 1, ore: 3 },
      min: { lumber: 1, brick: 0, wool: 0, grain: 1, ore: 3 },
      max: { lumber: 1, brick: 0, wool: 0, grain: 1, ore: 3 },
      unplayedDevTurns: [],
    };
    state.tradeOffers = [
      {
        id: 'jump_to_7',
        fromPlayerId: b1,
        toPlayerIds: null,
        give: { lumber: 1 },
        get: { grain: 1 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 8,
      },
    ];
    expect(chooseSmartBotAction(redactState(state, b2), b2, mem2)).toEqual({
      type: 'declineTrade',
      offerId: 'jump_to_7',
    });

    // Harbor dominance check: give b2 a 2:1 lumber harbor; b1 (at 2 VP) asks for 2 lumber for 1 ore -> b2 declines!
    state.longestRoadHolder = null;
    state.longestRoadLength = 0;
    state.largestArmyHolder = null;
    state.largestArmyCount = 0;
    const lumberHarbor = state.board.harbors.find((h) => h.type === 'lumber')!;
    state.players[b2].pieces.settlements = [lumberHarbor.v1];
    state.players[b2].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 1 };
    state.bank.ore = 10;
    state.tradeOffers = [
      {
        id: 'harbor_dominated',
        fromPlayerId: b1,
        toPlayerIds: null,
        give: { ore: 1 },
        get: { lumber: 2 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 9,
      },
    ];
    expect(chooseSmartBotAction(redactState(state, b2), b2, createBotMemory())).toEqual({
      type: 'declineTrade',
      offerId: 'harbor_dominated',
    });
  });

  it('enforces road-saving discipline when a legal settlement spot is open and no aimless bank trades under 7 cards, while finding 2-step Trade -> Trade -> City chains', () => {
    let state = makeTestGame('discipline-and-chains-1', 3, 'standard');
    const [b1] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Build 1 road that actually opens a legal settlement vertex, then give b1 { lumber: 1, brick: 1, wool: 1 }
    const openingEdge = getLegalRoadEdges(state, b1).find((e) => {
      state.players[b1].pieces.roads.push(e);
      const count = getLegalSettlementVertices(state, b1, false).length;
      state.players[b1].pieces.roads.pop();
      return count > 0;
    })!;
    expect(openingEdge).toBeTruthy();
    state.players[b1].pieces.roads.push(openingEdge);
    const openSetSpots = getLegalSettlementVertices(state, b1, false);
    expect(openSetSpots.length).toBeGreaterThan(0);

    state.turnIndex = 0;
    state.phase = 'main';
    state.players[b1].resources = { lumber: 1, brick: 1, wool: 1, grain: 0, ore: 0 };
    // Road-saving: should NOT burn wood+brick on a random extra road when a settlement spot is already open!
    const roadSavePlan = searchBestTurnPlan(redactState(state, b1), b1, new Set());
    expect(roadSavePlan.action.type).toBe('endTurn');

    // No-aimless-bank-trade: with 4 lumber + 1 ore (5 cards, <=7), trading 4:1 enables NO build -> should endTurn!
    state.players[b1].resources = { lumber: 4, brick: 0, wool: 0, grain: 0, ore: 1 };
    const noSpecTrade = searchBestTurnPlan(redactState(state, b1), b1, new Set());
    expect(noSpecTrade.action.type).toBe('endTurn');

    // 2-step Trade Chain: with 4 lumber + 4 wool + 2 grain + 1 ore -> Trade(4L->1O) -> Trade(4W->1O) -> Build City!
    state.players[b1].resources = { lumber: 4, brick: 0, wool: 4, grain: 2, ore: 1 };
    const chainPlan = searchBestTurnPlan(redactState(state, b1), b1, new Set());
    expect(chainPlan.action.type).toBe('maritimeTrade');
    if (chainPlan.action.type === 'maritimeTrade') {
      expect(chainPlan.action.getResource).toBe('ore');
    }
  });

  it('tracks exact unseen dev deck composition and follows sharp pre-roll knight discipline', () => {
    let state = makeTestGame('dev-unseen-knight-1', 3, 'standard');
    const [b1, b2] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Mark all 14 knights & 6 progress cards publicly played across players -> all 5 unseen cards are VPs!
    state.players[b1].playedKnights = 7;
    state.players[b1].playedDevCards = { knight: 7, roadBuilding: 1, yearOfPlenty: 1, monopoly: 1 };
    state.players[b2].playedKnights = 7;
    state.players[b2].playedDevCards = { knight: 7, roadBuilding: 1, yearOfPlenty: 1, monopoly: 1 };
    state.devDeck = ['vp', 'vp', 'vp', 'vp', 'vp'];
    const unseen = getUnseenDevCounts(redactState(state, b1), b1);
    expect(unseen.vp).toBe(5);
    expect(unseen.knight).toBe(0);

    // Pre-roll knight rule: robber on a 2-token (1 pip) hex touching b1 -> roll first!
    // Robber on a 6/8-token (5 pips) hex touching b1 -> play pre-roll knight!
    state.turnIndex = 0;
    state.turnNumber = 6;
    state.phase = 'roll';
    state.largestArmyHolder = b1;
    state.largestArmyCount = 7;
    state.players[b1].playedDevThisTurn = false;
    state.players[b1].devCards = [{ id: 'k1', type: 'knight', boughtTurn: 2 }];

    const myVert = state.players[b1].pieces.settlements[0];
    const adjHexId = state.board.vertexToHexes[myVert].find(
      (hId) => state.board.hexes[hId].terrain !== 'desert',
    )!;
    state.robberHexId = adjHexId;
    state.board.hexes[adjHexId].numberToken = 2; // only 1 pip blocked -> don't waste pre-roll knight
    expect(chooseSmartBotAction(redactState(state, b1), b1)).toEqual({ type: 'rollDice' });

    state.board.hexes[adjHexId].numberToken = 8; // 5 pips blocked -> clear with pre-roll knight!
    expect(chooseSmartBotAction(redactState(state, b1), b1)).toEqual({ type: 'playKnight' });
  });

  it('detects board archetypes (OWS vs Road/Expansion) and single-hex scarcity bottlenecks dynamically', () => {
    // 1. OWS-heavy board: Ore/Grain/Wool on 6/8/5, Wood/Brick on 2/3/11/12
    const owsState = makeTestGame('arch-ows-1', 4, 'standard');
    for (const hId of owsState.board.hexOrder) {
      const h = owsState.board.hexes[hId];
      if (h.terrain === 'mountains' || h.terrain === 'fields') h.numberToken = 8;
      else if (h.terrain === 'pasture') h.numberToken = 5;
      else if (h.terrain === 'forest' || h.terrain === 'hills') h.numberToken = 2;
    }
    const owsView = redactState(owsState, owsState.turnOrder[0]);
    const owsAnalysis = analyzeBoardForSetup(owsView);
    expect(owsAnalysis.dominantArchetype).toBe('ows');
    expect(selectSetupStrategy(owsView, owsState.turnOrder[0], owsAnalysis).archetype).toBe('ows');

    // 2. Road/Expansion board: Wood/Brick on 6/8, Ore starved on 2
    const roadState = makeTestGame('arch-road-1', 4, 'standard');
    for (const hId of roadState.board.hexOrder) {
      const h = roadState.board.hexes[hId];
      if (h.terrain === 'forest' || h.terrain === 'hills') h.numberToken = 8;
      else if (h.terrain === 'fields') h.numberToken = 5;
      else if (h.terrain === 'pasture') h.numberToken = 4;
      else if (h.terrain === 'mountains') h.numberToken = 2;
    }
    const roadView = redactState(roadState, roadState.turnOrder[0]);
    const roadAnalysis = analyzeBoardForSetup(roadView);
    expect(roadAnalysis.dominantArchetype).toBe('road_expansion');

    // 3. Single-hex Grain bottleneck: only ONE fields hex gets an 8, all others get 2
    const bottleState = makeTestGame('arch-bottle-1', 4, 'standard');
    let firstField = true;
    for (const hId of bottleState.board.hexOrder) {
      const h = bottleState.board.hexes[hId];
      if (h.terrain === 'fields') {
        h.numberToken = firstField ? 8 : 2;
        firstField = false;
      } else if (h.terrain !== 'desert') {
        h.numberToken = 5;
      }
    }
    const bottleAnalysis = analyzeBoardForSetup(redactState(bottleState, bottleState.turnOrder[0]));
    expect(bottleAnalysis.strongHexCount.grain).toBe(1);
    expect(bottleAnalysis.bottleneckScore.grain).toBeGreaterThan(1.5);
  });

  it('uses last-pick joint (v1, v2) search to lock a killer 2:1 port + matching resource cluster combo', () => {
    const state = makeTestGame('last-pick-port-1', 4, 'standard');
    const [b1, b2, b3, b4] = state.turnOrder;
    const lumberHarbor = state.board.harbors.find((h) => h.type === 'lumber')!;

    // Make the board a huge Lumber + 2:1 Lumber Port showcase:
    // Put 2 adjacent high-pip forest hexes (6 & 8) inland and moderate numbers elsewhere
    for (const hId of state.board.hexOrder) {
      const h = state.board.hexes[hId];
      if (h.terrain === 'forest') h.numberToken = 8;
      else if (h.terrain === 'desert') h.numberToken = null;
      else h.numberToken = 3;
    }
    // Give one vertex adjacent to lumberHarbor.v1's hex a 5 grain so the port isn't completely barren
    const portHex = (state.board.vertexToHexes[lumberHarbor.v1] ?? []).find(
      (hId) => state.board.hexes[hId].terrain !== 'desert',
    );
    if (portHex) state.board.hexes[portHex].numberToken = 5;

    // Advance setup to b4 (last pick!) by placing b1, b2, b3 on non-lumber-port spots
    const forbidden = new Set<string>([
      lumberHarbor.v1,
      lumberHarbor.v2,
      ...(state.board.vertexToVertices[lumberHarbor.v1] ?? []),
      ...(state.board.vertexToVertices[lumberHarbor.v2] ?? []),
    ]);
    for (const pId of [b1, b2, b3]) {
      const legal = getLegalSettlementVertices(state, pId, true).filter(
        (v) => !forbidden.has(v) && getVertexInfo(state.board, v).pipsByResource.lumber === 0,
      );
      const chosenV = legal[0] ?? getLegalSettlementVertices(state, pId, true)[0];
      let res = applyAction(state, pId, { type: 'placeSetupSettlement', vertexId: chosenV });
      if ('error' in res) throw new Error(res.error);
      let next = res.state;
      const e = getLegalRoadEdges(next, pId, chosenV)[0];
      res = applyAction(next, pId, { type: 'placeSetupRoad', edgeId: e });
      if ('error' in res) throw new Error(res.error);
      next = res.state;
      Object.assign(state, next);
    }

    expect(getActivePlayerId(state)).toBe(b4);
    expect(state.setup?.round).toBe(1);

    // Let b4 execute its back-to-back Round 1 + Round 2 picks!
    const pickedVerts: string[] = [];
    for (let step = 0; step < 4; step++) {
      const act = chooseSmartBotAction(redactState(state, b4), b4)!;
      if (act.type === 'placeSetupSettlement') pickedVerts.push(act.vertexId);
      const res = applyAction(state, b4, act);
      if ('error' in res) throw new Error(res.error);
      Object.assign(state, res.state);
    }

    expect(pickedVerts).toHaveLength(2);
    const totalLumberPips = pickedVerts.reduce(
      (sum, v) => sum + getVertexInfo(state.board, v).pipsByResource.lumber,
      0,
    );
    const ownsOrReachesLumberPort = pickedVerts.some((v) => {
      if (v === lumberHarbor.v1 || v === lumberHarbor.v2) return true;
      for (const n1 of state.board.vertexToVertices[v] ?? []) {
        for (const n2 of state.board.vertexToVertices[n1] ?? []) {
          if (n2 === lumberHarbor.v1 || n2 === lumberHarbor.v2) return true;
        }
      }
      return false;
    });
    expect(totalLumberPips).toBeGreaterThanOrEqual(8);
    expect(ownsOrReachesLumberPort).toBe(true);
  });

  it('points initial setup road toward a reachable matching 2:1 port and penalizes double-sitting on the same 6/8 hex', () => {
    const state = makeTestGame('setup-road-port-1', 4, 'standard');
    const [b1] = state.turnOrder;
    const lumberHarbor = state.board.harbors.find((h) => h.type === 'lumber')!;

    // Find an inland vertex 2 hops away from lumberHarbor.v1 that touches a forest hex
    let startV: string | null = null;
    let edgeTowardPort: string | null = null;
    for (const midV of state.board.vertexToVertices[lumberHarbor.v1] ?? []) {
      for (const candV of state.board.vertexToVertices[midV] ?? []) {
        if (candV === lumberHarbor.v1 || candV === lumberHarbor.v2) continue;
        const e = (state.board.vertexToEdges[candV] ?? []).find((eId) => {
          const [u, w] = state.board.edgeToVertices[eId];
          return (u === candV && w === midV) || (w === candV && u === midV);
        });
        if (e) {
          startV = candV;
          edgeTowardPort = e;
          break;
        }
      }
      if (startV) break;
    }
    expect(startV).toBeTruthy();
    expect(edgeTowardPort).toBeTruthy();

    // Give startV massive lumber production (2 forest hexes with 8 & 6) and make other hexes weak (2)
    for (const hId of state.board.hexOrder) {
      const h = state.board.hexes[hId];
      if (h.terrain !== 'desert') h.numberToken = 2;
    }
    for (const hId of state.board.vertexToHexes[startV!] ?? []) {
      state.board.hexes[hId].terrain = 'forest';
      state.board.hexes[hId].numberToken = 8;
    }
    state.players[b1].pieces.settlements = [startV!];

    const chosenEdge = pickStrategicSetupRoad(redactState(state, b1), b1, startV!);
    expect(chosenEdge).toBe(edgeTowardPort);

    // Robber-magnet check: verify same-hex double-sitting penalty reduces opening score
    const view = redactState(state, b1);
    const analysis = analyzeBoardForSetup(view);
    const balProf = buildStrategyProfile('balanced', 'middle');
    const sharedHexId = (state.board.vertexToHexes[startV!] ?? [])[0];
    const hexVerts = state.board.hexToVertices[sharedHexId] ?? [];
    // Pick two non-adjacent vertices on the same 8-hex
    const vA = hexVerts[0];
    const vB = hexVerts.find((v) => v !== vA && !(state.board.vertexToVertices[vA] ?? []).includes(v))!;
    // Find an equivalent-pip vertex NOT on sharedHexId
    const otherHexId = state.board.hexOrder.find(
      (h) => h !== sharedHexId && state.board.hexes[h].terrain !== 'desert',
    )!;
    state.board.hexes[otherHexId].terrain = 'forest';
    state.board.hexes[otherHexId].numberToken = 8;
    const vOther = (state.board.hexToVertices[otherHexId] ?? []).find(
      (v) =>
        v !== vA &&
        !(state.board.vertexToVertices[vA] ?? []).includes(v) &&
        !(state.board.vertexToHexes[v] ?? []).includes(sharedHexId) &&
        getVertexInfo(state.board, v).totalPips === getVertexInfo(state.board, vB).totalPips,
    );
    if (vOther) {
      const occSame = new Map<string, { playerId: string; kind: 'settlement' | 'city' }>([
        [vA, { playerId: b1, kind: 'settlement' }],
        [vB, { playerId: b1, kind: 'settlement' }],
      ]);
      const occSplit = new Map<string, { playerId: string; kind: 'settlement' | 'city' }>([
        [vA, { playerId: b1, kind: 'settlement' }],
        [vOther, { playerId: b1, kind: 'settlement' }],
      ]);
      const sameHexScore = scoreStrategicOpeningEmpire(view, b1, [vA, vB], occSame, analysis, balProf);
      const splitHexScore = scoreStrategicOpeningEmpire(view, b1, [vA, vOther], occSplit, analysis, balProf);
      expect(splitHexScore).toBeGreaterThan(sameHexScore);
    }
  });

  it('detects 1-road gap Longest Road sandbagging, targets the 7-VP sandbagger over an 8-VP leader, and embargoes trades to them', () => {
    let state = makeTestGame('anti-sandbag-1', 3, 'standard');
    const [b1, cleo, human] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Build a clean 7-edge simple path of unoccupied edges on the board for `human`,
    // then REMOVE the middle edge (index 3) so `human` has two 3-road segments with a 1-road gap!
    const occupiedEdges = new Set<string>();
    const occupiedVerts = new Set<string>();
    for (const p of Object.values(state.players)) {
      for (const e of p.pieces.roads) occupiedEdges.add(e);
      for (const v of [...p.pieces.settlements, ...p.pieces.cities]) occupiedVerts.add(v);
    }

    let pathEdges: string[] | null = null;
    const findPath = (curV: string, usedV: Set<string>, accE: string[]): string[] | null => {
      if (accE.length === 7) return accE;
      for (const eId of state.board.vertexToEdges[curV] ?? []) {
        if (occupiedEdges.has(eId)) continue;
        const [u, w] = state.board.edgeToVertices[eId];
        const nextV = u === curV ? w : u;
        if (usedV.has(nextV) || occupiedVerts.has(nextV)) continue;
        usedV.add(nextV);
        const found = findPath(nextV, usedV, [...accE, eId]);
        if (found) return found;
        usedV.delete(nextV);
      }
      return null;
    };
    for (const startV of state.board.vertexOrder) {
      if (occupiedVerts.has(startV)) continue;
      pathEdges = findPath(startV, new Set([startV]), []);
      if (pathEdges) break;
    }
    expect(pathEdges).toBeTruthy();

    const gapEdge = pathEdges![3];
    const leftSeg = pathEdges!.slice(0, 3);
    const rightSeg = pathEdges!.slice(4, 7);
    // Clear human's setup roads and give them the two disconnected 3-road segments (6 roads total, max connected = 3!)
    state.players[human].pieces.roads = [...leftSeg, ...rightSeg];

    // Cleo sits at 8 public VP (2 cities=4 + 2 settlements? use 2 cities=4 + LR(6)=2 + LA=2 = 8 VP!)
    state.players[cleo].pieces.cities = [...state.players[cleo].pieces.settlements];
    state.players[cleo].pieces.settlements = [];
    state.longestRoadHolder = cleo;
    state.longestRoadLength = 6;
    state.largestArmyHolder = cleo;
    state.largestArmyCount = 3;
    state.players[cleo].resources = { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 1 };

    // Human sits at 7 public VP (3 cities + 1 settlement = 7 VP; looks lower than Cleo's 8 VP!)
    // and holds 2 cards (enough to drop the 1 bridging road -> LR jumps 3 -> 7, stealing LR from Cleo!)
    const extraSetts = getLegalSettlementVertices(state, human, true).slice(0, 2);
    state.players[human].pieces.cities = [...state.players[human].pieces.settlements, extraSetts[0]];
    state.players[human].pieces.settlements = [extraSetts[1]];
    state.players[human].resources = { lumber: 1, brick: 1, wool: 0, grain: 0, ore: 0 };

    state.turnIndex = 0;
    state.phase = 'robber_steal';
    state.robberCandidates = [cleo, human];

    const view = redactState(state, b1);
    const stealth = analyzeOpponentStealthThreats(view, human);
    expect(stealth.currentRoadLen).toBe(3);
    expect(stealth.maxRoadLenIn1).toBe(7);
    expect(stealth.isGapBridge).toBe(true);
    expect(stealth.canStealLRIn1).toBe(true);
    expect(stealth.bridgeEdgeId).toBe(gapEdge);
    expect(stealth.latentAwardVP).toBe(2);

    // Threat score & robber steal MUST target the 7-VP sandbagger over 8-VP Cleo!
    expect(computeOpponentThreat(view, human, b1)).toBeGreaterThan(
      computeOpponentThreat(view, cleo, b1),
    );
    expect(chooseSmartBotAction(view, b1)).toEqual({ type: 'stealCard', victimId: human });

    // Trade Embargo check: drop human to 6 public VP (3 cities = 6 VP) + 1-road LR bridge (+2 latent VP = 8 effective VP)
    // Bot MUST strictly embargo and decline even a juicy 2:1 offer from human!
    state.players[human].pieces.settlements = [];
    state.phase = 'main';
    state.players[b1].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 2 };
    state.tradeOffers = [
      {
        id: 'sandbag_offer',
        fromPlayerId: human,
        toPlayerIds: null,
        give: { ore: 2 },
        get: { lumber: 1 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 10,
      },
    ];
    const tradeView = redactState(state, b1);
    expect(isOpponentUnderTradeEmbargo(tradeView, human)).toBe(true);
    expect(chooseSmartBotAction(tradeView, b1)).toEqual({
      type: 'declineTrade',
      offerId: 'sandbag_offer',
    });
  });

  it('maintains strong pip discipline in initial placements (zero 1-hex coastal trash, desert, or zero-wheat openings across 8 boards)', () => {
    const configs: Array<[string, number, 'standard' | 'large']> = [
      ['setup-disc-4p-1', 4, 'standard'],
      ['setup-disc-4p-2', 4, 'standard'],
      ['setup-disc-4p-3', 4, 'standard'],
      ['setup-disc-4p-4', 4, 'standard'],
      ['setup-disc-3p-1', 3, 'standard'],
      ['setup-disc-6p-1', 6, 'large'],
      ['setup-disc-6p-2', 6, 'large'],
      ['setup-disc-6p-3', 6, 'large'],
    ];

    let totalEmpires = 0;
    let sumPips = 0;

    for (const [seed, playerCount, boardSize] of configs) {
      let state = makeTestGame(seed, playerCount, boardSize);
      while (state.phase === 'setup') {
        const active = getActivePlayerId(state)!;
        const act = chooseSmartBotAction(redactState(state, active), active)!;
        if (act.type === 'placeInitialSettlement') {
          const vHexes = state.board.vertexToHexes[act.vertexId] ?? [];
          const prodHexes = vHexes.filter((hId) => state.board.hexes[hId].numberToken !== null);
          const hasDesert = vHexes.some((hId) => state.board.hexes[hId].terrain === 'desert');
          expect(prodHexes.length).toBeGreaterThanOrEqual(2);
          expect(hasDesert).toBe(false);
        }
        const res = applyAction(state, active, act);
        if ('error' in res) throw new Error(res.error);
        state = res.state;
      }

      for (const pid of state.turnOrder) {
        totalEmpires++;
        let grainPips = 0;
        let totalPips = 0;
        for (const vId of state.players[pid].pieces.settlements) {
          const info = getVertexInfo(state.board, vId);
          totalPips += info.totalPips;
          grainPips += info.pipsByResource.grain;
        }
        sumPips += totalPips;
        expect(grainPips).toBeGreaterThan(0);
        expect(totalPips).toBeGreaterThanOrEqual(16);
      }
    }

    expect(sumPips / totalEmpires).toBeGreaterThanOrEqual(19.0);
  });

  it('enforces GM Monopoly haul discipline (holds Monopoly in midgame on tiny hauls, executes Dirty Trade-Then-Monopoly bait on big hauls)', () => {
    let state = makeTestGame('gm-monopoly-1', 4, 'standard');
    const [b1, b2, b3, b4] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    state.turnIndex = 0;
    state.turnNumber = 10;
    state.phase = 'main';
    state.players[b1].playedDevThisTurn = false;
    state.players[b1].devCards = [{ id: 'm1', type: 'monopoly', boughtTurn: 4 }];
    state.players[b1].resources = { lumber: 2, brick: 0, wool: 0, grain: 2, ore: 2 };
    // Make b2, b3, b4 hold 3 lumber total + b2 holds 2 ore -> Dirty Monopoly bait: dump 2 lumber for 1 ore, then Monopoly lumber!
    state.players[b2].resources = { lumber: 2, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.players[b3].resources = { lumber: 1, brick: 1, wool: 0, grain: 0, ore: 0 };
    state.players[b4].resources = { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 0 };

    const mem = createBotMemory();
    const view = redactState(state, b1);
    const setBelief = (
      m: BotMemory,
      pid: string,
      counts: { lumber: number; brick: number; wool: number; grain: number; ore: number },
    ) => {
      m.tracker.beliefs[pid] = {
        min: { ...counts },
        max: { ...counts },
        expected: { ...counts },
        unplayedDevTurns: [],
      };
    };
    setBelief(mem, b2, { lumber: 2, brick: 0, wool: 0, grain: 0, ore: 2 });
    setBelief(mem, b3, { lumber: 1, brick: 1, wool: 0, grain: 0, ore: 0 });
    setBelief(mem, b4, { lumber: 0, brick: 0, wool: 1, grain: 0, ore: 0 });

    const act1 = chooseSmartBotAction(view, b1, mem);
    expect(act1?.type).toBe('offerTrade');
    if (act1?.type === 'offerTrade') {
      expect(act1.give.lumber).toBeGreaterThanOrEqual(1);
      expect(mem.dirtyMonopolyTarget).toBe('lumber');
    }

    // Tiny mid-game haul check: if opponents only hold 2 wool total and we're at 2 VP, DON'T waste Monopoly!
    const memSmall = createBotMemory();
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    state.players[b2].resources = { lumber: 0, brick: 0, wool: 2, grain: 0, ore: 0 };
    state.players[b3].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    state.players[b4].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    setBelief(memSmall, b2, { lumber: 0, brick: 0, wool: 2, grain: 0, ore: 0 });
    setBelief(memSmall, b3, { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
    setBelief(memSmall, b4, { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
    const smallAct = chooseSmartBotAction(redactState(state, b1), b1, memSmall);
    expect(smallAct?.type).toBe('endTurn');
  });

  it('refuses 4-VP award-steal trades that hand Wood/Brick to a rival 1 road from stealing OUR Longest Road', () => {
    let state = makeTestGame('award-swing-guard-1', 4, 'standard');
    const [b1, rival] = state.turnOrder;
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Give b1 Longest Road (length 5) and give rival a 5-road connected chain (needs just 1 road to reach 6 and steal OUR LR!)
    const occupiedVerts = new Set<string>();
    for (const p of Object.values(state.players)) {
      for (const v of [...p.pieces.settlements, ...p.pieces.cities]) occupiedVerts.add(v);
    }
    const buildChain = (len: number, forbiddenEdges: Set<string>): string[] => {
      const dfs = (v: string, usedV: Set<string>, path: string[]): string[] | null => {
        if (path.length === len) return path;
        for (const e of state.board.vertexToEdges[v] ?? []) {
          if (forbiddenEdges.has(e)) continue;
          const [u, w] = state.board.edgeToVertices[e];
          const next = u === v ? w : u;
          if (usedV.has(next) || occupiedVerts.has(next)) continue;
          usedV.add(next);
          const res = dfs(next, usedV, [...path, e]);
          if (res) return res;
          usedV.delete(next);
        }
        return null;
      };
      for (const sv of state.board.vertexOrder) {
        if (occupiedVerts.has(sv)) continue;
        const found = dfs(sv, new Set([sv]), []);
        if (found) return found;
      }
      return [];
    };

    const existingEdges = new Set<string>();
    for (const p of Object.values(state.players)) {
      for (const e of p.pieces.roads) existingEdges.add(e);
    }
    const b1Chain = buildChain(5, existingEdges);
    for (const e of b1Chain) existingEdges.add(e);
    const rivalChain = buildChain(6, existingEdges);
    expect(b1Chain.length).toBe(5);
    expect(rivalChain.length).toBe(6);

    state.players[b1].pieces.roads = b1Chain;
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;
    // Rival has only 2 public VP (well under 7-VP embargo!) and 5 connected roads (1 road away from stealing OUR LR!)
    state.players[rival].pieces.roads = rivalChain.slice(0, 5);
    state.players[rival].resources = { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 2 };
    state.players[b1].resources = { lumber: 0, brick: 2, wool: 0, grain: 2, ore: 1 };

    // Rival offers juicy 2 Ore for 1 Brick (would normally look tempting, but hands rival our Longest Road = 4-VP swing!)
    state.turnIndex = 1;
    state.phase = 'main';
    state.tradeOffers = [
      {
        id: 'lr_steal_trap',
        fromPlayerId: rival,
        toPlayerIds: [b1],
        give: { ore: 2 },
        get: { brick: 1 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 10,
      },
    ];

    const act = chooseSmartBotAction(redactState(state, b1), b1);
    expect(act).toEqual({ type: 'declineTrade', offerId: 'lr_steal_trap' });
  });
});
