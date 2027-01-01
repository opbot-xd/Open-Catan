import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  applyClientPatch,
  chooseSmartBotAction,
  createBotMemory,
  type ClientGameState,
  type ClientMessage,
  type ServerMessage,
} from '@catan/shared';
import { createCatanServer, type CatanServerHandle } from '../src/index.js';

interface TestClient {
  ws: WebSocket;
  playerId: string | null;
  state: ClientGameState;
  lastVersion: number;
  close: () => Promise<void>;
}

function assertNoHiddenInfoLeak(viewerId: string | null, msg: ServerMessage): void {
  const checkState = (st: { devDeck?: unknown; players: Record<string, unknown> }) => {
    if ('devDeck' in st && st.devDeck !== undefined) {
      throw new Error(`LEAK: devDeck exposed to ${viewerId}`);
    }
    for (const [pId, pObj] of Object.entries(st.players)) {
      const rec = pObj as Record<string, unknown>;
      if ('resources' in rec && rec.resources !== undefined) {
        throw new Error(`LEAK: players[${pId}].resources exposed to ${viewerId}`);
      }
      if ('devCards' in rec && rec.devCards !== undefined) {
        throw new Error(`LEAK: players[${pId}].devCards exposed to ${viewerId}`);
      }
      if ('pendingClaims' in rec && rec.pendingClaims !== undefined) {
        throw new Error(`LEAK: players[${pId}].pendingClaims exposed to ${viewerId}`);
      }
    }
  };

  if (msg.type === 'welcome' || msg.type === 'snapshot') {
    checkState(msg.state as unknown as { devDeck?: unknown; players: Record<string, unknown> });
  } else if (msg.type === 'events') {
    checkState(msg.patch as unknown as { devDeck?: unknown; players: Record<string, unknown> });
    for (const ev of msg.events) {
      if (ev.type === 'cardStolen' && viewerId !== ev.thiefId && viewerId !== ev.victimId && ev.resource) {
        throw new Error(`LEAK: cardStolen.resource exposed to ${viewerId}`);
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

async function connectClient(
  url: string,
  roomCode: string,
  opts: { name?: string; spectate?: boolean },
): Promise<TestClient> {
  const ws = new WebSocket(url, { perMessageDeflate: false });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  const clientRef: { current: TestClient | null } = { current: null };

  const welcome = await new Promise<Extract<ServerMessage, { type: 'welcome' }>>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timeout waiting for welcome')), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      if (!clientRef.current) {
        if (msg.type === 'welcome') {
          clearTimeout(t);
          assertNoHiddenInfoLeak(msg.playerId, msg);
          resolve(msg);
        }
        return;
      }
      const c = clientRef.current;
      assertNoHiddenInfoLeak(c.playerId, msg);
      if (msg.type === 'snapshot') {
        c.state = msg.state;
        c.lastVersion = msg.state.stateVersion;
      } else if (msg.type === 'events') {
        if (msg.stateVersion !== c.lastVersion + 1) {
          throw new Error(`Version gap for ${c.playerId}: expected ${c.lastVersion + 1}, got ${msg.stateVersion}`);
        }
        c.state = applyClientPatch(c.state, msg.patch);
        c.lastVersion = msg.stateVersion;
      } else if (msg.type === 'presence') {
        c.state = { ...c.state, players: msg.players, stateVersion: msg.stateVersion };
        c.lastVersion = msg.stateVersion;
      }
    });
    ws.send(
      JSON.stringify({
        type: 'hello',
        roomCode,
        name: opts.name,
        spectate: opts.spectate,
      } satisfies ClientMessage),
    );
  });

  const client: TestClient = {
    ws,
    playerId: welcome.playerId,
    state: welcome.state,
    lastVersion: welcome.state.stateVersion,
    close: () =>
      new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        ws.once('close', () => resolve());
        ws.close();
      }),
  };
  clientRef.current = client;
  return client;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('waitUntil timed out');
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('Lobby bots & automated multi-bot gameplay', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function startServer(roomCode = 'bot-room') {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-botlobby-'));
    const srv: CatanServerHandle = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 3,
      persistDebounceMs: 50,
      botActionDelayMs: 5,
      botTradeWaitMs: 30,
      sbpAutoSkipMs: 500,
    });
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });
    return { srv, url: `ws://127.0.0.1:${srv.port}/ws`, roomCode };
  }

  it('allows host to add/remove/recolor multiple bots in lobby, rejects non-host/spectator, and auto-upgrades 4p board at 5 players', async () => {
    const { url, roomCode } = await startServer();

    const host = await connectClient(url, roomCode, { name: 'Alice' });
    const guest = await connectClient(url, roomCode, { name: 'Bob' });
    const spec = await connectClient(url, roomCode, { spectate: true });
    cleanups.push(() => host.close(), () => guest.close(), () => spec.close());

    // Switch to 4-player board first
    host.ws.send(JSON.stringify({ type: 'lobbySettings', settings: { boardSize: 'standard' } } satisfies ClientMessage));
    await waitUntil(() => host.state.settings.boardSize === 'standard');

    // Non-host and spectator cannot add bots
    guest.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    spec.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    await new Promise((r) => setTimeout(r, 40));
    expect(Object.keys(host.state.players)).toHaveLength(2);

    // Host adds 2 bots -> 2 humans + 2 bots = 4 players (still standard board)
    host.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    host.ws.send(JSON.stringify({ type: 'addBot', name: 'CatanMaster' } satisfies ClientMessage));
    await waitUntil(() => Object.keys(host.state.players).length === 4);

    const bots = Object.values(host.state.players).filter((p) => p.isBot);
    expect(bots).toHaveLength(2);
    expect(bots.every((b) => b.ready && b.connected && !b.isHost)).toBe(true);
    expect(bots.some((b) => b.name === 'CatanMaster')).toBe(true);
    expect(host.state.settings.boardSize).toBe('standard');

    // Host can recolor a bot
    const bot1 = bots[0];
    const unusedColor = (['purple', 'pink', 'teal', 'black'] as const).find(
      (c) => !Object.values(host.state.players).some((p) => p.color === c),
    )!;
    host.ws.send(JSON.stringify({ type: 'setColor', seatId: bot1.id, color: unusedColor } satisfies ClientMessage));
    await waitUntil(() => host.state.players[bot1.id]?.color === unusedColor);

    // Adding a 3rd bot (5th total player) auto-upgrades boardSize to 'large'
    host.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    await waitUntil(() => Object.keys(host.state.players).length === 5 && host.state.settings.boardSize === 'large');
    expect(host.state.board.hexOrder).toHaveLength(30);
    expect(guest.state.board.hexOrder).toHaveLength(30);

    // Non-host cannot remove a bot
    guest.ws.send(JSON.stringify({ type: 'removeBot', seatId: bot1.id } satisfies ClientMessage));
    await new Promise((r) => setTimeout(r, 40));
    expect(host.state.players[bot1.id]).toBeDefined();

    // Host removes bot1 -> back to 4 players
    host.ws.send(JSON.stringify({ type: 'removeBot', seatId: bot1.id } satisfies ClientMessage));
    await waitUntil(() => !host.state.players[bot1.id]);
    expect(Object.keys(host.state.players)).toHaveLength(4);
  });

  it('plays a complete game with 2 real players + 3 smart bots (5 players) to gameover with zero leaks/desyncs, and preserves bots on resetToLobby', async () => {
    const { url, roomCode } = await startServer('five-player-bots');

    const p1 = await connectClient(url, roomCode, { name: 'Human1' });
    const p2 = await connectClient(url, roomCode, { name: 'Human2' });
    const spec = await connectClient(url, roomCode, { spectate: true });
    cleanups.push(() => p1.close(), () => p2.close(), () => spec.close());

    // Host adds 3 bots (2 humans + 3 bots = 5 players) and sets targetVP to 8 for a crisp test
    p1.ws.send(JSON.stringify({ type: 'lobbySettings', settings: { targetVP: 8 } } satisfies ClientMessage));
    p1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    p1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    p1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    p2.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));

    await waitUntil(
      () =>
        Object.keys(p1.state.players).length === 5 &&
        Object.values(p1.state.players).every((p) => p.ready || p.isHost),
    );

    p1.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
    await waitUntil(() => p1.state.phase === 'order_roll' || p1.state.phase === 'setup');

    // Drive the two human clients with chooseSmartBotAction while the server automatically drives all 3 bots!
    const mem1 = createBotMemory();
    const mem2 = createBotMemory();
    let seq = 1;
    let lastActedVer1 = -1;
    let lastActedVer2 = -1;

    await waitUntil(() => {
      if (p1.state.phase === 'gameover' && p2.state.phase === 'gameover' && spec.state.phase === 'gameover') {
        return true;
      }
      if (p1.playerId && p1.lastVersion !== lastActedVer1) {
        const act1 = chooseSmartBotAction(p1.state, p1.playerId, mem1);
        if (act1) {
          lastActedVer1 = p1.lastVersion;
          p1.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: act1 } satisfies ClientMessage));
        }
      }
      if (p2.playerId && p2.lastVersion !== lastActedVer2) {
        const act2 = chooseSmartBotAction(p2.state, p2.playerId, mem2);
        if (act2) {
          lastActedVer2 = p2.lastVersion;
          p2.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: act2 } satisfies ClientMessage));
        }
      }
      return false;
    }, 25_000);

    expect(p1.state.winnerId).toBeTruthy();
    expect(p2.state.winnerId).toBe(p1.state.winnerId);
    expect(spec.state.winnerId).toBe(p1.state.winnerId);

    // Reset to lobby -> bots stay in lobby, connected & ready, and Human1 stays host
    p1.ws.send(JSON.stringify({ type: 'resetToLobby' } satisfies ClientMessage));
    await waitUntil(() => p1.state.phase === 'lobby' && p2.state.phase === 'lobby');

    const lobbyPlayers = Object.values(p1.state.players);
    expect(lobbyPlayers).toHaveLength(5);
    const lobbyBots = lobbyPlayers.filter((p) => p.isBot);
    expect(lobbyBots).toHaveLength(3);
    expect(lobbyBots.every((b) => b.connected && b.ready && !b.isHost)).toBe(true);
    expect(p1.state.players[p1.playerId!]?.isHost).toBe(true);
  }, 30_000);

  it('keeps bots online and resumes bot play after server restart from persisted snapshot', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-bot-persist-'));
    const roomCode = 'persist-bot-room';
    const srv1 = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 3,
      persistDebounceMs: 20,
      botActionDelayMs: 5,
      botTradeWaitMs: 30,
    });

    const url1 = `ws://127.0.0.1:${srv1.port}/ws`;
    const p1 = await connectClient(url1, roomCode, { name: 'HostHuman' });
    p1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    p1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    await waitUntil(() => Object.keys(p1.state.players).length === 3);

    await p1.close();
    await srv1.close();

    // Restart server from the same dataDir
    const srv2 = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 3,
      persistDebounceMs: 20,
      botActionDelayMs: 5,
      botTradeWaitMs: 30,
    });
    cleanups.push(async () => {
      await srv2.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    const restored = srv2.room.getStateSnapshot();
    const restoredBots = Object.values(restored.players).filter((p) => p.isBot);
    const restoredHumans = Object.values(restored.players).filter((p) => !p.isBot);
    expect(restoredBots).toHaveLength(2);
    expect(restoredBots.every((b) => b.connected && b.ready && !b.isHost)).toBe(true);
    expect(restoredHumans).toHaveLength(1);
    expect(restoredHumans[0].connected).toBe(false);
  });

  it('waits naturally before accepting incoming trades so humans have time to read offers', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-bot-pace-'));
    const roomCode = 'pace-room';
    const srv = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 3,
      persistDebounceMs: 50,
      botActionDelayMs: 120,
      botTradeResponseMs: 350,
      botTradeWaitMs: 600,
    });
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    const url = `ws://127.0.0.1:${srv.port}/ws`;
    const h1 = await connectClient(url, roomCode, { name: 'HumanA' });
    const h2 = await connectClient(url, roomCode, { name: 'HumanB' });
    cleanups.push(() => h1.close(), () => h2.close());

    h1.ws.send(JSON.stringify({ type: 'addBot' } satisfies ClientMessage));
    h2.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));
    await waitUntil(() => Object.keys(h1.state.players).length === 3 && h1.state.players[h2.playerId!]?.ready);

    h1.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
    await waitUntil(() => h1.state.phase !== 'lobby');

    // Put room cleanly into HumanA's main phase with a sweet 2:1 offer to the table (HumanB + Bot)
    const snap = srv.room.getStateSnapshot();
    const bot = Object.values(snap.players).find((p) => p.isBot)!;
    snap.phase = 'main';
    snap.turnIndex = snap.turnOrder.indexOf(h1.playerId!);
    snap.players[h1.playerId!].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 2 };
    snap.players[bot.id].resources = { lumber: 3, brick: 0, wool: 0, grain: 2, ore: 1 };
    snap.players[bot.id].pieces.settlements = [snap.board.vertexOrder[0]];
    snap.players[h2.playerId!].resources = { lumber: 1, brick: 0, wool: 0, grain: 0, ore: 0 };

    const sentAt = Date.now();
    h1.ws.send(
      JSON.stringify({
        type: 'action',
        clientSeq: 1,
        action: { type: 'offerTrade', toPlayerIds: null, give: { ore: 2 }, get: { lumber: 1 } },
      } satisfies ClientMessage),
    );

    // Wait 180ms: bot must NOT have accepted yet (gives HumanB time to read!)
    await new Promise((r) => setTimeout(r, 180));
    expect(srv.room.getStateSnapshot().tradeOffers).toHaveLength(1);

    // After the full human-reading grace period (~350 * 1.45 = ~508ms), bot accepts!
    await waitUntil(() => srv.room.getStateSnapshot().stats.tradesCompleted === 1, 2000);
    expect(Date.now() - sentAt).toBeGreaterThanOrEqual(420);
  });
});
