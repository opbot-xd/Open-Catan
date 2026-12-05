import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage } from '@catan/shared';
import { createCatanServer } from '../packages/server/src/index.js';

function sendAuthAndAwaitResponse(
  url: string,
  msg: ClientMessage,
): Promise<{ message: ServerMessage; closeCode: number | null }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { perMessageDeflate: false });
    let message: ServerMessage | null = null;
    ws.on('open', () => ws.send(JSON.stringify(msg)));
    ws.on('message', (d) => {
      message = JSON.parse(d.toString()) as ServerMessage;
      if (message.type === 'welcome') {
        ws.close();
        resolve({ message, closeCode: null });
      }
    });
    ws.on('close', (code) => {
      if (message) {
        resolve({ message, closeCode: code });
      } else {
        reject(new Error(`Socket closed (${code}) before receiving response`));
      }
    });
    ws.on('error', reject);
  });
}

async function testAuthBruteForceRateLimit(): Promise<void> {
  console.log('Testing ROOM_CODE brute-force rate limiting (20 failures -> lockout + expiry)...');
  const dataDir1 = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-ratelimit-1-'));
  const srv1 = await createCatanServer({
    port: 0,
    roomCode: 'secret-room-code',
    dataDir: dataDir1,
    debugMinPlayers: 3,
  });

  try {
    const wsUrl = `ws://127.0.0.1:${srv1.port}/ws`;
    for (let i = 1; i <= 19; i++) {
      const res = await sendAuthAndAwaitResponse(wsUrl, {
        type: 'hello',
        roomCode: `wrong-${i}`,
        name: 'Attacker',
      });
      assert.equal(res.message.type, 'authError');
      assert.equal(res.message.reason, 'Invalid room code.');
      assert.equal(res.closeCode, 4003);
    }

    // 20th failed attempt triggers lockout
    const res20 = await sendAuthAndAwaitResponse(wsUrl, {
      type: 'hello',
      roomCode: 'wrong-20',
      name: 'Attacker',
    });
    assert.equal(res20.message.type, 'authError');
    assert.match(res20.message.reason, /Too many failed attempts/);
    assert.equal(res20.closeCode, 4003);

    // 21st attempt with the CORRECT room code is still rejected while locked out
    const res21 = await sendAuthAndAwaitResponse(wsUrl, {
      type: 'hello',
      roomCode: 'secret-room-code',
      name: 'Attacker',
    });
    assert.equal(res21.message.type, 'authError');
    assert.match(res21.message.reason, /Too many failed attempts/);
    assert.equal(res21.closeCode, 4008);

    // claimSeat is also blocked while locked out
    const resClaim = await sendAuthAndAwaitResponse(wsUrl, {
      type: 'claimSeat',
      roomCode: 'secret-room-code',
      seatId: 'p_none',
      seatName: 'Alice',
    });
    assert.equal(resClaim.message.type, 'authError');
    assert.match(resClaim.message.reason, /Too many failed attempts/);
    assert.equal(resClaim.closeCode, 4008);
  } finally {
    await srv1.close();
    await fs.rm(dataDir1, { recursive: true, force: true });
  }

  // Verify lockout expires and valid auth succeeds afterward
  const dataDir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-ratelimit-2-'));
  const srv2 = await createCatanServer({
    port: 0,
    roomCode: 'secret-room-code',
    dataDir: dataDir2,
    debugMinPlayers: 3,
    authMaxFailures: 3,
    authWindowMs: 5_000,
    authLockoutMs: 150,
  });

  try {
    const wsUrl = `ws://127.0.0.1:${srv2.port}/ws`;
    for (let i = 1; i <= 3; i++) {
      const r = await sendAuthAndAwaitResponse(wsUrl, {
        type: 'hello',
        roomCode: `bad-${i}`,
        name: 'User',
      });
      assert.equal(r.message.type, 'authError');
    }

    const blocked = await sendAuthAndAwaitResponse(wsUrl, {
      type: 'hello',
      roomCode: 'secret-room-code',
      name: 'User',
    });
    assert.equal(blocked.message.type, 'authError');
    assert.match(blocked.message.reason, /Too many failed attempts/);

    await new Promise((r) => setTimeout(r, 200));

    const allowed = await sendAuthAndAwaitResponse(wsUrl, {
      type: 'hello',
      roomCode: 'secret-room-code',
      name: 'User',
    });
    assert.equal(allowed.message.type, 'welcome');
    console.log('✓ Auth rate limit (20 failures -> lockout, claimSeat gated, lockout expiry) verified.');
  } finally {
    await srv2.close();
    await fs.rm(dataDir2, { recursive: true, force: true });
  }
}

testAuthBruteForceRateLimit().catch((err) => {
  console.error(err);
  process.exit(1);
});
