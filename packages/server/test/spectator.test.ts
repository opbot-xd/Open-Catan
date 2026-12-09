import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage } from '@catan/shared';
import { createCatanServer, type CatanServerHandle } from '../src/index.js';

interface TestClient {
  ws: WebSocket;
  messages: ServerMessage[];
  close: () => Promise<void>;
}

async function connectClient(
  url: string,
  hello: Extract<ClientMessage, { type: 'hello' }>,
): Promise<{ client: TestClient; firstMsg: ServerMessage }> {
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

  ws.send(JSON.stringify(hello));
  const firstMsg = await nextMessage();

  return {
    firstMsg,
    client: {
      ws,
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

function waitForMessage(
  ws: WebSocket,
  predicate: (msg: ServerMessage) => boolean,
  timeoutMs = 3000,
): Promise<ServerMessage> {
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

describe('Spectator mode', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startTestServer(roomCode = 'spec-room') {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-spec-'));
    const srv: CatanServerHandle = await createCatanServer({
      port: 0,
      roomCode,
      dataDir: tmpDir,
      debugMinPlayers: 2,
      persistDebounceMs: 50,
    });
    cleanups.push(async () => {
      await srv.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });
    return { srv, url: `ws://127.0.0.1:${srv.port}/ws`, roomCode };
  }

  it('rejects spectators with an invalid room code', async () => {
    const { url } = await startTestServer('secret-code');
    const { client, firstMsg } = await connectClient(url, {
      type: 'hello',
      roomCode: 'wrong-code',
      spectate: true,
    });
    cleanups.push(() => client.close());

    expect(firstMsg.type).toBe('authError');
    if (firstMsg.type === 'authError') {
      expect(firstMsg.reason).toContain('Invalid room code');
    }
  });

  it('grants read-only redacted state, ignores mutations, and tracks spectatorCount', async () => {
    const { srv, url, roomCode } = await startTestServer();

    const p1 = await connectClient(url, { type: 'hello', roomCode, name: 'Alice' });
    cleanups.push(() => p1.client.close());
    expect(p1.firstMsg.type).toBe('welcome');

    const p2 = await connectClient(url, { type: 'hello', roomCode, name: 'Bob' });
    cleanups.push(() => p2.client.close());
    expect(p2.firstMsg.type).toBe('welcome');

    // Join as spectator
    const presenceJoinP1 = waitForMessage(
      p1.client.ws,
      (m) => m.type === 'presence' && m.spectatorCount === 1,
    );
    const spec = await connectClient(url, { type: 'hello', roomCode, spectate: true });
    cleanups.push(() => spec.client.close());

    expect(spec.firstMsg.type).toBe('welcome');
    if (spec.firstMsg.type !== 'welcome') throw new Error('expected welcome');
    expect(spec.firstMsg.role).toBe('spectator');
    expect(spec.firstMsg.playerId).toBeNull();
    expect(spec.firstMsg.playerToken).toBeNull();
    expect(spec.firstMsg.spectatorCount).toBe(1);
    expect(spec.firstMsg.state.self).toBeNull();
    expect('devDeck' in spec.firstMsg.state).toBe(false);
    for (const pubPlayer of Object.values(spec.firstMsg.state.players)) {
      const rec = pubPlayer as unknown as Record<string, unknown>;
      expect(rec.resources).toBeUndefined();
      expect(rec.devCards).toBeUndefined();
      expect(rec.pendingClaims).toBeUndefined();
    }

    await presenceJoinP1;

    // Spectator mutations (startGame, chat, action) must be ignored
    const versionBefore = srv.room.getStateSnapshot().stateVersion;
    spec.client.ws.send(JSON.stringify({ type: 'startGame' } satisfies ClientMessage));
    spec.client.ws.send(JSON.stringify({ type: 'chat', text: 'hello' } satisfies ClientMessage));
    spec.client.ws.send(
      JSON.stringify({ type: 'action', clientSeq: 1, action: { type: 'rollDice' } } satisfies ClientMessage),
    );

    // requestSnapshot from spectator works and returns redacted state
    const snapPromise = waitForMessage(spec.client.ws, (m) => m.type === 'snapshot');
    spec.client.ws.send(JSON.stringify({ type: 'requestSnapshot' } satisfies ClientMessage));
    const snap = await snapPromise;
    expect(snap.type).toBe('snapshot');
    if (snap.type === 'snapshot') {
      expect(snap.state.self).toBeNull();
      expect(snap.state.phase).toBe('lobby');
      expect(snap.state.stateVersion).toBe(versionBefore);
    }

    // Disconnecting spectator decrements spectatorCount to 0
    const presenceLeaveP1 = waitForMessage(
      p1.client.ws,
      (m) => m.type === 'presence' && m.spectatorCount === 0,
    );
    await spec.client.close();
    await presenceLeaveP1;
  });

  it('clears isSpectator if a spectator socket later claims a disconnected seat', async () => {
    const { url, roomCode } = await startTestServer();

    const p1 = await connectClient(url, { type: 'hello', roomCode, name: 'Alice' });
    cleanups.push(() => p1.client.close());
    const p2 = await connectClient(url, { type: 'hello', roomCode, name: 'Bob' });
    cleanups.push(() => p2.client.close());
    const bobId = p2.firstMsg.type === 'welcome' ? p2.firstMsg.playerId! : '';

    // Disconnect Bob so his seat can be claimed
    const bobDisc = waitForMessage(
      p1.client.ws,
      (m) => m.type === 'presence' && m.players[bobId]?.connected === false,
    );
    await p2.client.close();
    await bobDisc;

    // Connect as spectator, then claim Bob's seat on the same socket
    const spec = await connectClient(url, { type: 'hello', roomCode, spectate: true });
    cleanups.push(() => spec.client.close());
    expect(spec.firstMsg.type).toBe('welcome');
    if (spec.firstMsg.type === 'welcome') {
      expect(spec.firstMsg.spectatorCount).toBe(1);
    }

    const reclaimedWelcome = waitForMessage(
      spec.client.ws,
      (m) => m.type === 'welcome' && m.role === 'player',
    );
    spec.client.ws.send(
      JSON.stringify({
        type: 'claimSeat',
        roomCode,
        seatId: bobId,
        seatName: 'Bob',
      } satisfies ClientMessage),
    );
    const welcomeAfterClaim = await reclaimedWelcome;
    if (welcomeAfterClaim.type === 'welcome') {
      expect(welcomeAfterClaim.playerId).toBe(bobId);
      expect(welcomeAfterClaim.spectatorCount).toBe(0);
    }
  });
});
