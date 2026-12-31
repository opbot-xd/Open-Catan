import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage } from '@catan/shared';
import { createCatanServer, type CatanServerHandle } from '../src/index.js';

interface TestClient {
  ws: WebSocket;
  playerId: string;
  messages: ServerMessage[];
  close: () => Promise<void>;
}

async function connectPlayer(
  url: string,
  roomCode: string,
  name: string,
): Promise<{ client: TestClient; welcome: Extract<ServerMessage, { type: 'welcome' }> }> {
  const ws = new WebSocket(url, { perMessageDeflate: false });
  const messages: ServerMessage[] = [];
  const waiters: Array<(msg: ServerMessage) => void> = [];

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString()) as ServerMessage;
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else messages.push(msg);
  });

  const nextMessage = () =>
    messages.length > 0
      ? Promise.resolve(messages.shift()!)
      : new Promise<ServerMessage>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('Timed out waiting for WS message')), 3000);
          waiters.push((m) => {
            clearTimeout(t);
            resolve(m);
          });
        });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  ws.send(JSON.stringify({ type: 'hello', roomCode, name } satisfies ClientMessage));
  const firstMsg = await nextMessage();
  if (firstMsg.type !== 'welcome' || !firstMsg.playerId) {
    throw new Error(`Expected welcome for ${name}, got ${firstMsg.type}`);
  }

  return {
    welcome: firstMsg,
    client: {
      ws,
      playerId: firstMsg.playerId,
      messages,
      close: () =>
        new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) {
            resolve();
            return;
          }
          ws.once('close', () => resolve());
          ws.close();
        }),
    },
  };
}

function waitForMessage<T extends ServerMessage>(
  ws: WebSocket,
  predicate: (msg: ServerMessage) => msg is T,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for matching WS message'));
    }, timeoutMs);
    const onMsg = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      if (predicate(msg)) {
        clearTimeout(t);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Board size lobby selection & 4-player cap', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startTestServer(roomCode = 'board-room') {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-bsize-'));
    const srv: CatanServerHandle = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 3,
      persistDebounceMs: 50,
    });
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });
    return { srv, url: `ws://127.0.0.1:${srv.port}/ws`, roomCode };
  }

  it('defaults to big board, supports switching to 4-player board & rerolling, and auto-upgrades when a 5th player joins', async () => {
    const { srv, url, roomCode } = await startTestServer();

    // Connect 4 players (p1 is host)
    const p1 = await connectPlayer(url, roomCode, 'Host');
    cleanups.push(() => p1.client.close());
    expect(p1.welcome.state.settings.boardSize).toBe('large');
    expect(p1.welcome.state.board.size).toBe('large');
    expect(p1.welcome.state.board.hexOrder.length).toBe(30);
    expect(p1.welcome.state.bank.lumber).toBe(24);

    const p2 = await connectPlayer(url, roomCode, 'P2');
    cleanups.push(() => p2.client.close());
    const p3 = await connectPlayer(url, roomCode, 'P3');
    cleanups.push(() => p3.client.close());
    const p4 = await connectPlayer(url, roomCode, 'P4');
    cleanups.push(() => p4.client.close());

    // Host switches to 4-player standard board
    const snapStdP1 = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.settings.boardSize === 'standard',
    );
    const snapStdP4 = waitForMessage(
      p4.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.settings.boardSize === 'standard',
    );
    p1.client.ws.send(
      JSON.stringify({ type: 'lobbySettings', settings: { boardSize: 'standard' } } satisfies ClientMessage),
    );
    const [s1, s4] = await Promise.all([snapStdP1, snapStdP4]);
    expect(s1.state.board.size).toBe('standard');
    expect(s1.state.board.hexOrder.length).toBe(19);
    expect(s1.state.board.harbors.length).toBe(9);
    expect(s1.state.bank.lumber).toBe(19);
    expect(s4.state.board.hexOrder.length).toBe(19);

    // Host rerolls board with custom seed while keeping 4-player board
    const snapReroll = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.settings.boardSeed === 'custom-4p',
    );
    p1.client.ws.send(JSON.stringify({ type: 'rerollBoard', seed: 'custom-4p' } satisfies ClientMessage));
    const rerolled = await snapReroll;
    expect(rerolled.state.settings.boardSize).toBe('standard');
    expect(rerolled.state.board.size).toBe('standard');
    expect(rerolled.state.board.hexOrder.length).toBe(19);

    // 5th player joins -> server automatically upgrades lobby back to big board and sends snapshot
    const versionBeforeP5 = srv.room.getStateSnapshot().stateVersion;
    const snapUpgradedP1 = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' &&
        m.state.settings.boardSize === 'large' &&
        Object.keys(m.state.players).length === 5,
    );
    const p5 = await connectPlayer(url, roomCode, 'P5');
    cleanups.push(() => p5.client.close());

    expect(p5.welcome.state.settings.boardSize).toBe('large');
    expect(p5.welcome.state.board.size).toBe('large');
    expect(p5.welcome.state.board.hexOrder.length).toBe(30);
    expect(p5.welcome.state.bank.lumber).toBe(24);
    expect(p5.welcome.state.stateVersion).toBe(versionBeforeP5 + 1);

    const upgradedP1 = await snapUpgradedP1;
    expect(upgradedP1.state.board.hexOrder.length).toBe(30);
    expect(upgradedP1.state.bank.lumber).toBe(24);
    expect(upgradedP1.state.stateVersion).toBe(versionBeforeP5 + 1);

    // Host attempting to force standard board while 5 players are in lobby stays on large
    const snapClamped = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.stateVersion === versionBeforeP5 + 2,
    );
    p1.client.ws.send(
      JSON.stringify({ type: 'lobbySettings', settings: { boardSize: 'standard' } } satisfies ClientMessage),
    );
    const clamped = await snapClamped;
    expect(clamped.state.settings.boardSize).toBe('large');
    expect(clamped.state.board.hexOrder.length).toBe(30);

    // Disconnect P5 and kick seat -> back to 4 players -> host can select standard again
    const p5Disc = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' && m.players[p5.client.playerId]?.connected === false,
    );
    await p5.client.close();
    await p5Disc;

    const p5Kicked = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' && !m.players[p5.client.playerId],
    );
    p1.client.ws.send(
      JSON.stringify({ type: 'kickSeat', seatId: p5.client.playerId } satisfies ClientMessage),
    );
    await p5Kicked;

    const snapStdAgain = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.settings.boardSize === 'standard',
    );
    p1.client.ws.send(
      JSON.stringify({ type: 'lobbySettings', settings: { boardSize: 'standard' } } satisfies ClientMessage),
    );
    const stdAgain = await snapStdAgain;
    expect(stdAgain.state.board.hexOrder.length).toBe(19);

    // Ready up P2, P3, P4 and start game on 4-player board
    for (const c of [p2.client, p3.client, p4.client]) {
      c.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));
    }
    await waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' &&
        [p2.client.playerId, p3.client.playerId, p4.client.playerId].every((id) => m.players[id]?.ready),
    );

    const gameSnapP1 = waitForMessage(
      p1.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.phase === 'order_roll',
    );
    p1.client.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
    const started = await gameSnapP1;
    expect(started.state.settings.boardSize).toBe('standard');
    expect(started.state.board.hexOrder.length).toBe(19);
    expect(started.state.bank.lumber).toBe(19);
    expect(started.state.devDeckCount).toBe(25);
    expect(started.state.settings.showBankStats).toBe(false);
  });

  it('defaults showBankStats to false and lets the host toggle it in the lobby', async () => {
    const { url, roomCode } = await startTestServer('bank-stats-room');
    const host = await connectPlayer(url, roomCode, 'Host');
    cleanups.push(() => host.client.close());
    const guest = await connectPlayer(url, roomCode, 'Guest');
    cleanups.push(() => guest.client.close());
    const p3 = await connectPlayer(url, roomCode, 'P3');
    cleanups.push(() => p3.client.close());

    expect(host.welcome.state.settings.showBankStats).toBe(false);
    expect(guest.welcome.state.settings.showBankStats).toBe(false);

    // Non-host attempt is ignored
    guest.client.ws.send(
      JSON.stringify({ type: 'lobbySettings', settings: { showBankStats: true } } satisfies ClientMessage),
    );

    // Host enables Show Bank Stats
    const snapEnabled = waitForMessage(
      guest.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.settings.showBankStats === true,
    );
    host.client.ws.send(
      JSON.stringify({ type: 'lobbySettings', settings: { showBankStats: true } } satisfies ClientMessage),
    );
    const enabled = await snapEnabled;
    expect(enabled.state.settings.showBankStats).toBe(true);

    // Ready up and start -> setting carries into active game
    guest.client.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));
    p3.client.ws.send(JSON.stringify({ type: 'ready', ready: true } satisfies ClientMessage));
    await waitForMessage(
      host.client.ws,
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' &&
        Boolean(m.players[guest.client.playerId]?.ready && m.players[p3.client.playerId]?.ready),
    );

    const startedSnap = waitForMessage(
      host.client.ws,
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
        m.type === 'snapshot' && m.state.phase === 'order_roll',
    );
    host.client.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
    const started = await startedSnap;
    expect(started.state.settings.showBankStats).toBe(true);
  });
});
