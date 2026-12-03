import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {
  applyClientPatch,
  BUILDING_COSTS,
  getActivePlayerId,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getMaritimeRates,
  hasResources,
  PIECE_LIMITS,
  RESOURCES,
  sumResources,
  type ClientGameState,
  type ClientMessage,
  type GameAction,
  type Resource,
  type ResourceCounts,
  type ServerMessage,
} from '@catan/shared';
import { createCatanServer } from '../packages/server/src/index.js';

interface BotClient {
  ws: WebSocket;
  name: string;
  playerId: string;
  playerToken: string;
  state: ClientGameState | null;
  lastVersion: number;
  offeredTradeThisTurn: boolean;
  pendingSeqWaiters: Map<number, { sentAt: number; receivedBy: Set<string>; resolve: () => void }>;
}

function assertNoHiddenInfoLeak(viewerId: string, msg: ServerMessage): void {
  const checkState = (st: { devDeck?: unknown; players: Record<string, unknown> }) => {
    if ('devDeck' in st && st.devDeck !== undefined) {
      throw new Error(`LEAK: devDeck exposed to ${viewerId}`);
    }
    for (const [pId, pObj] of Object.entries(st.players)) {
      const rec = pObj as Record<string, unknown>;
      if ('resources' in rec && rec.resources !== undefined) {
        throw new Error(`LEAK: players[${pId}].resources exposed in public view to ${viewerId}`);
      }
      if ('devCards' in rec && rec.devCards !== undefined) {
        throw new Error(`LEAK: players[${pId}].devCards exposed in public view to ${viewerId}`);
      }
      if ('pendingClaims' in rec && rec.pendingClaims !== undefined) {
        throw new Error(`LEAK: players[${pId}].pendingClaims exposed in public view to ${viewerId}`);
      }
    }
  };

  if (msg.type === 'welcome' || msg.type === 'snapshot') {
    checkState(msg.state as unknown as { devDeck?: unknown; players: Record<string, unknown> });
  } else if (msg.type === 'events') {
    checkState(msg.patch as unknown as { devDeck?: unknown; players: Record<string, unknown> });
    for (const ev of msg.events) {
      if (ev.type === 'cardStolen' && viewerId !== ev.thiefId && viewerId !== ev.victimId && ev.resource) {
        throw new Error(`LEAK: cardStolen.resource exposed to third party ${viewerId}`);
      }
      if (ev.type === 'devCardBought' && viewerId !== ev.playerId && ev.card) {
        throw new Error(`LEAK: devCardBought.card exposed to ${viewerId}`);
      }
      if (ev.type === 'cardsDiscarded' && viewerId !== ev.playerId && ev.resources) {
        throw new Error(`LEAK: cardsDiscarded.resources exposed to ${viewerId}`);
      }
    }
  }
}

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function chooseBotAction(bot: BotClient): GameAction | null {
  const st = bot.state;
  const self = st?.self;
  if (!st || !self) return null;
  if (st.phase === 'lobby' || st.phase === 'gameover') return null;

  // Claim any pending resources manually first!
  for (const r of RESOURCES) {
    if (self.pendingClaims[r] > 0) {
      return { type: 'claimResource', resource: r };
    }
  }

  // Respond to incoming trades if affordable
  if (st.phase === 'main') {
    const incoming = st.tradeOffers.find(
      (o) =>
        o.fromPlayerId !== bot.playerId &&
        (!o.toPlayerIds || o.toPlayerIds.includes(bot.playerId)) &&
        !o.declinedBy.includes(bot.playerId),
    );
    if (incoming) {
      if (hasResources(self.resources, incoming.get) && Math.random() < 0.45) {
        return { type: 'acceptTrade', offerId: incoming.id };
      }
      return { type: 'declineTrade', offerId: incoming.id };
    }
  }

  // Discard if required
  if (st.phase === 'discard') {
    const req = st.discardRequired[bot.playerId];
    if (req && req > 0) {
      const pool: Resource[] = [];
      for (const r of RESOURCES) {
        for (let i = 0; i < self.resources[r]; i++) pool.push(r);
      }
      const chosen: Partial<ResourceCounts> = {};
      for (let i = 0; i < req && pool.length > 0; i++) {
        const idx = Math.floor(Math.random() * pool.length);
        const r = pool.splice(idx, 1)[0];
        chosen[r] = (chosen[r] ?? 0) + 1;
      }
      return { type: 'discardCards', resources: chosen };
    }
    return null;
  }

  // Synthetic full state for shared legal-placement helpers
  const synthPlayers: Record<string, any> = {};
  for (const [id, p] of Object.entries(st.players)) {
    synthPlayers[id] =
      id === bot.playerId
        ? self
        : {
            ...p,
            resources: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 },
            devCards: [],
            pendingClaims: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 },
            pendingClaimSources: {},
          };
  }
  const synthState: any = { ...st, players: synthPlayers, devDeck: new Array(st.devDeckCount).fill('knight') };
  const activeId = getActivePlayerId(synthState);
  if (activeId !== bot.playerId) return null;

  if (st.phase === 'setup' && st.setup) {
    if (st.setup.step === 'settlement') {
      const legal = getLegalSettlementVertices(synthState, bot.playerId, true);
      return { type: 'placeSetupSettlement', vertexId: pickRandom(legal) };
    }
    const legal = getLegalRoadEdges(synthState, bot.playerId, st.setup.lastSettlementVertexId);
    return { type: 'placeSetupRoad', edgeId: pickRandom(legal) };
  }

  if (st.phase === 'roll') {
    // Occasionally play pre-roll knight
    if (
      !self.playedDevThisTurn &&
      self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < st.turnNumber) &&
      Math.random() < 0.35
    ) {
      return { type: 'playKnight' };
    }
    bot.offeredTradeThisTurn = false;
    return { type: 'rollDice' };
  }

  if (st.phase === 'robber_move') {
    const hexChoices = st.board.hexOrder.filter((id) => id !== st.robberHexId);
    return { type: 'moveRobber', hexId: pickRandom(hexChoices) };
  }

  if (st.phase === 'robber_steal') {
    return { type: 'stealCard', victimId: pickRandom(st.robberCandidates) };
  }

  if (st.phase === 'road_building') {
    const edges = getLegalRoadEdges(synthState, bot.playerId);
    return { type: 'placeFreeRoad', edgeId: pickRandom(edges) };
  }

  if (st.phase === 'main' || st.phase === 'sbp') {
    // Prioritize City -> Settlement -> Road -> Dev Card -> Play Dev -> Maritime -> Player Trade -> End/Pass
    const legalCities = getLegalCityVertices(synthState, bot.playerId);
    if (legalCities.length > 0 && hasResources(self.resources, BUILDING_COSTS.city)) {
      return { type: 'buildCity', vertexId: pickRandom(legalCities) };
    }

    const legalSets = getLegalSettlementVertices(synthState, bot.playerId, false);
    if (legalSets.length > 0 && hasResources(self.resources, BUILDING_COSTS.settlement)) {
      return { type: 'buildSettlement', vertexId: pickRandom(legalSets) };
    }

    const legalRoads = getLegalRoadEdges(synthState, bot.playerId);
    if (
      legalRoads.length > 0 &&
      self.pieces.roads.length < PIECE_LIMITS.roads &&
      hasResources(self.resources, BUILDING_COSTS.road)
    ) {
      return { type: 'buildRoad', edgeId: pickRandom(legalRoads) };
    }

    if (st.devDeckCount > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
      return { type: 'buyDevCard' };
    }

    // Play non-VP dev cards
    const canPlayDev = st.phase === 'main' || st.settings.sbpAllowPlayDevCards;
    if (canPlayDev && !self.playedDevThisTurn) {
      const playable = self.devCards.find((c) => c.type !== 'vp' && c.boughtTurn < st.turnNumber);
      if (playable) {
        if (playable.type === 'knight') return { type: 'playKnight' };
        if (playable.type === 'roadBuilding') return { type: 'playRoadBuilding' };
        if (playable.type === 'monopoly') return { type: 'playMonopoly', resource: pickRandom(RESOURCES) };
        if (playable.type === 'yearOfPlenty') {
          const avail = RESOURCES.filter((r) => st.bank[r] > 0);
          if (avail.length > 0) {
            return {
              type: 'playYearOfPlenty',
              resources: [pickRandom(avail), pickRandom(avail)],
            };
          }
        }
      }
    }

    // Maritime trade excess resources to keep game moving briskly
    if (st.phase === 'main' || st.settings.sbpAllowMaritime) {
      const rates = getMaritimeRates(synthState, bot.playerId);
      const tradable = RESOURCES.filter((r) => self.resources[r] >= rates[r]);
      if (tradable.length > 0) {
        const giveRes = pickRandom(tradable);
        const wantOpts = RESOURCES.filter((r) => r !== giveRes && st.bank[r] > 0);
        if (wantOpts.length > 0) {
          return {
            type: 'maritimeTrade',
            giveResource: giveRes,
            giveAmount: rates[giveRes],
            getResource: pickRandom(wantOpts),
          };
        }
      }
    }

    // Propose at most 1 player trade per turn so bots test trading without looping
    if (st.phase === 'main' && !bot.offeredTradeThisTurn && sumResources(self.resources) >= 1) {
      const owned = RESOURCES.filter((r) => self.resources[r] > 0);
      const giveRes = pickRandom(owned);
      const wantOpts = RESOURCES.filter((r) => r !== giveRes);
      bot.offeredTradeThisTurn = true;
      return {
        type: 'offerTrade',
        toPlayerIds: null,
        give: { [giveRes]: 1 },
        get: { [pickRandom(wantOpts)]: 1 },
      };
    }

    return st.phase === 'main' ? { type: 'endTurn' } : { type: 'passSbp' };
  }

  return null;
}

async function runSimulation(): Promise<void> {
  const GAMES = 50;
  const ROOM_CODE = 'bot-sim';
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-bots-'));
  const srv = await createCatanServer({
    port: 0,
    roomCode: ROOM_CODE,
    dataDir: tmpDir,
    debugMinPlayers: 6,
    sbpAutoSkipMs: 60_000, // bots explicitly send passSbp
    persistDebounceMs: 50,
  });

  let lastSentAction: { bot: string; action: GameAction } | null = null;
  const latenciesMs: number[] = [];
  let totalActions = 0;

  try {
    const bots: BotClient[] = [];
    const inflight = new Map<
      string,
      { sentAt: number; seenBy: Set<string> }
    >();

    // Connect 6 bots
    for (let i = 0; i < 6; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`, { perMessageDeflate: false });
      const bot: BotClient = {
        ws,
        name: `Bot-${i + 1}`,
        playerId: '',
        playerToken: '',
        state: null,
        lastVersion: 0,
        offeredTradeThisTurn: false,
        pendingSeqWaiters: new Map(),
      };

      await new Promise<void>((resolve, reject) => {
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'hello', roomCode: ROOM_CODE, name: bot.name } satisfies ClientMessage));
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as ServerMessage;
          if (msg.type === 'welcome') {
            bot.playerId = msg.playerId;
            bot.playerToken = msg.playerToken;
            bot.state = msg.state;
            bot.lastVersion = msg.state.stateVersion;
            assertNoHiddenInfoLeak(bot.playerId, msg);
            resolve();
            return;
          }
          if (msg.type === 'actionRejected') {
            throw new Error(`Action rejected for ${bot.name}: ${msg.reason} (last=${JSON.stringify(lastSentAction)})`);
          }
          if (msg.type === 'snapshot') {
            assertNoHiddenInfoLeak(bot.playerId, msg);
            bot.state = msg.state;
            bot.lastVersion = msg.state.stateVersion;
          } else if (msg.type === 'events') {
            assertNoHiddenInfoLeak(bot.playerId, msg);
            if (!bot.state) throw new Error('events before state');
            if (msg.stateVersion !== bot.lastVersion + 1) {
              throw new Error(`DESYNC on ${bot.name}: expected v${bot.lastVersion + 1}, got v${msg.stateVersion}`);
            }
            bot.lastVersion = msg.stateVersion;
            bot.state = applyClientPatch(bot.state, msg.patch);

            if (msg.clientSeqAck) {
              const key = `${msg.clientSeqAck.playerId}:${msg.clientSeqAck.clientSeq}`;
              const tracker = inflight.get(key);
              if (tracker) {
                tracker.seenBy.add(bot.playerId);
                if (tracker.seenBy.size === 6) {
                  latenciesMs.push(performance.now() - tracker.sentAt);
                  inflight.delete(key);
                }
              }
            }
          } else if (msg.type === 'presence') {
            if (bot.state) {
              bot.state = { ...bot.state, players: msg.players, stateVersion: msg.stateVersion };
              bot.lastVersion = msg.stateVersion;
            }
          }
        });
        ws.on('error', reject);
      });

      bots.push(bot);
    }

    // Set all ready & lower targetVP to 8 or keep 10? Spec says full games (default 10 VP)! Let's play full 10 VP games!
    for (const b of bots) {
      b.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));
    }
    await new Promise((r) => setTimeout(r, 40));

    let clientSeq = 1;
    const tStart = performance.now();

    for (let gameIdx = 0; gameIdx < GAMES; gameIdx++) {
      const host = bots[0];
      if (gameIdx === 0) {
        host.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
      } else {
        host.ws.send(JSON.stringify({ type: 'rematch' } satisfies ClientMessage));
      }

      // Wait until phase becomes setup
      await new Promise<void>((resolve) => {
        const check = () => {
          if (bots.every((b) => b.state?.phase === 'setup')) resolve();
          else setTimeout(check, 2);
        };
        check();
      });

      // Play until gameover
      let steps = 0;
      while (bots[0].state?.phase !== 'gameover') {
        if (steps++ > 12_000) {
          throw new Error(`Game ${gameIdx + 1} exceeded step limit in phase ${bots[0].state?.phase}`);
        }
        // Wait for all bots to sync to same stateVersion
        const targetVer = Math.max(...bots.map((b) => b.lastVersion));
        if (!bots.every((b) => b.lastVersion === targetVer)) {
          await new Promise((r) => setTimeout(r, 1));
          continue;
        }

        let sentAny = false;
        for (const b of bots) {
          const act = chooseBotAction(b);
          if (act) {
            const seq = clientSeq++;
            const key = `${b.playerId}:${seq}`;
            lastSentAction = { bot: b.name, action: act };
            inflight.set(key, { sentAt: performance.now(), seenBy: new Set() });
            b.ws.send(JSON.stringify({ type: 'action', clientSeq: seq, action: act } satisfies ClientMessage));
            totalActions++;
            sentAny = true;
            // Wait until all 6 bots receive this action's broadcast so latency & turn order stay crisp
            await new Promise<void>((resolve, reject) => {
              const deadline = Date.now() + 3000;
              const wait = () => {
                if (!inflight.has(key)) resolve();
                else if (Date.now() > deadline) reject(new Error(`Timeout waiting for ${key} (${act.type})`));
                else setImmediate(wait);
              };
              wait();
            });
            break;
          }
        }
        if (!sentAny) {
          await new Promise((r) => setTimeout(r, 2));
        }
      }

      // Verify all 6 bots agree on winner & stateVersion
      const winner = bots[0].state!.winnerId;
      for (const b of bots) {
        if (b.state?.winnerId !== winner || b.lastVersion !== bots[0].lastVersion) {
          throw new Error(`Endgame desync on game ${gameIdx + 1}`);
        }
      }
      if ((gameIdx + 1) % 10 === 0) {
        console.log(`Completed ${gameIdx + 1}/${GAMES} full 6-player games (last winner=${winner}, turns=${bots[0].state?.stats.totalTurns})`);
      }
    }

    const elapsedSec = ((performance.now() - tStart) / 1000).toFixed(2);
    latenciesMs.sort((a, b) => a - b);
    const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
    const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;
    const p99 = latenciesMs[Math.floor(latenciesMs.length * 0.99)] ?? 0;

    console.log('\n=== 6-Bot Simulation Summary ===');
    console.log(`Games completed : ${GAMES} / ${GAMES} (6 players, 10 VP, SBP ON)`);
    console.log(`Total actions   : ${totalActions}`);
    console.log(`Wall time       : ${elapsedSec}s`);
    console.log(`Action->All6 p50: ${p50.toFixed(3)} ms`);
    console.log(`Action->All6 p95: ${p95.toFixed(3)} ms`);
    console.log(`Action->All6 p99: ${p99.toFixed(3)} ms`);
    console.log('Hidden info leaks: 0');
    console.log('Desyncs          : 0');

    if (p95 >= 20) {
      throw new Error(`p95 latency ${p95.toFixed(2)}ms exceeded 20ms target`);
    }

    for (const b of bots) b.ws.close();
  } finally {
    await srv.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

void crypto; // keep import clean
runSimulation().catch((err) => {
  console.error(err);
  process.exit(1);
});
