import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {
  getLegalRoadEdges,
  getLegalSettlementVertices,
  type ClientMessage,
  type ServerMessage,
} from '@catan/shared';
import { createCatanServer } from '../packages/server/src/index.js';

function connectWs(url: string, hello: ClientMessage): Promise<{ ws: WebSocket; welcome: Extract<ServerMessage, { type: 'welcome' }> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { perMessageDeflate: false });
    ws.on('open', () => ws.send(JSON.stringify(hello)));
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString()) as ServerMessage;
      if (msg.type === 'welcome') resolve({ ws, welcome: msg });
      else if (msg.type === 'authError') reject(new Error(msg.reason));
    });
    ws.on('error', reject);
  });
}

async function testSigkillPersistence(): Promise<void> {
  console.log('1. Testing mid-game SIGKILL & disk snapshot recovery...');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-sigkill-'));
  const port = 18081;
  const roomCode = 'killtest';

  const startChild = () =>
    spawn('node', ['packages/server/dist/index.js'], {
      env: {
        ...process.env,
        PORT: String(port),
        ROOM_CODE: roomCode,
        DATA_DIR: dataDir,
        DEBUG_MIN_PLAYERS: '3',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  let proc = startChild();
  // Wait for /health
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  const clients = await Promise.all([
    connectWs(wsUrl, { type: 'hello', roomCode, name: 'Alice' }),
    connectWs(wsUrl, { type: 'hello', roomCode, name: 'Bob' }),
    connectWs(wsUrl, { type: 'hello', roomCode, name: 'Cara' }),
  ]);

  for (const c of clients) c.ws.send(JSON.stringify({ type: 'ready', ready: true }));
  await new Promise((r) => setTimeout(r, 40));
  clients[0].ws.send(JSON.stringify({ type: 'startGame' }));

  // Wait for setup snapshot & place first settlement
  let latestState = clients[0].welcome.state;
  await new Promise<void>((resolve) => {
    clients[0].ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMessage;
      if (m.type === 'snapshot') {
        latestState = m.state;
        if (m.state.phase === 'setup') resolve();
      }
    });
  });

  const firstId = latestState.turnOrder[0];
  const firstClient = clients.find((c) => c.welcome.playerId === firstId)!;
  const legalV = getLegalSettlementVertices(latestState as any, firstId, true);
  firstClient.ws.send(
    JSON.stringify({ type: 'action', clientSeq: 1, action: { type: 'placeSetupSettlement', vertexId: legalV[0] } }),
  );
  await new Promise((r) => setTimeout(r, 260)); // allow debounced atomic snapshot to hit disk

  const snapBefore = JSON.parse(await fs.readFile(path.join(dataDir, 'room.json'), 'utf8'));
  const savedVersion = snapBefore.state.stateVersion;
  const savedSeed = snapBefore.state.board.seed;
  assert.equal(snapBefore.state.players[firstId].pieces.settlements.length, 1);

  // SIGKILL the server process!
  proc.kill('SIGKILL');
  await new Promise((r) => proc.once('exit', r));
  for (const c of clients) c.ws.terminate();

  // Restart server from same DATA_DIR
  proc = startChild();
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // Reconnect Alice with saved playerToken
  const reconnected = await connectWs(wsUrl, {
    type: 'hello',
    roomCode,
    playerToken: clients[0].welcome.playerToken,
  });
  assert.equal(reconnected.welcome.playerId, clients[0].welcome.playerId);
  assert.equal(reconnected.welcome.state.stateVersion, savedVersion);
  assert.equal(reconnected.welcome.state.board.seed, savedSeed);
  assert.equal(reconnected.welcome.state.players[firstId].pieces.settlements.length, 1);
  assert.equal(reconnected.welcome.state.phase, 'setup');

  reconnected.ws.close();
  proc.kill('SIGTERM');
  await new Promise((r) => proc.once('exit', r));
  await fs.rm(dataDir, { recursive: true, force: true });
  console.log('   ✓ SIGKILL recovery verified (exact stateVersion, board, pieces, and tokens restored).');
}

async function testClientDropMidTradeAndTurn(): Promise<void> {
  console.log('2. Testing client drop & reconnect mid-turn, mid-trade, and mid-discard...');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-drop-'));
  const srv = await createCatanServer({
    port: 0,
    roomCode: 'droptest',
    dataDir,
    debugMinPlayers: 3,
    autoDiscardMs: 250,
    skipDisconnectMs: 250,
  });

  try {
    const wsUrl = `ws://127.0.0.1:${srv.port}/ws`;
    const clients = await Promise.all([
      connectWs(wsUrl, { type: 'hello', roomCode: 'droptest', name: 'P1' }),
      connectWs(wsUrl, { type: 'hello', roomCode: 'droptest', name: 'P2' }),
      connectWs(wsUrl, { type: 'hello', roomCode: 'droptest', name: 'P3' }),
    ]);

    for (const c of clients) c.ws.send(JSON.stringify({ type: 'ready', ready: true }));
    await new Promise((r) => setTimeout(r, 30));
    clients[0].ws.send(JSON.stringify({ type: 'startGame' }));
    await new Promise((r) => setTimeout(r, 40));

    // Advance setup via room's internal state or quick WS moves
    const st = srv.room.getStateSnapshot();
    let seq = 1;
    for (let step = 0; step < 12; step++) {
      const s = srv.room.getStateSnapshot();
      if (s.phase !== 'setup' || !s.setup) break;
      const pid = s.turnOrder[s.setup.orderIndex];
      const cli = clients.find((c) => c.welcome.playerId === pid)!;
      if (s.setup.step === 'settlement') {
        const v = getLegalSettlementVertices(s, pid, true)[0];
        cli.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: { type: 'placeSetupSettlement', vertexId: v } }));
      } else {
        const e = getLegalRoadEdges(s, pid, s.setup.lastSettlementVertexId)[0];
        cli.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: { type: 'placeSetupRoad', edgeId: e } }));
      }
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(srv.room.getStateSnapshot().phase, 'roll');
    const turnOwnerId = st.turnOrder[0];
    const ownerClient = clients.find((c) => c.welcome.playerId === turnOwnerId)!;

    // Give turnOwner 10 lumber and put state into main via rollDice
    ownerClient.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: { type: 'rollDice' } }));
    await new Promise((r) => setTimeout(r, 30));
    // If rolled 7, resolve robber quickly
    const afterRoll = srv.room.getStateSnapshot();
    if (afterRoll.phase === 'robber_move') {
      const hex = afterRoll.board.hexOrder.find((h) => h !== afterRoll.robberHexId)!;
      ownerClient.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: { type: 'moveRobber', hexId: hex } }));
      await new Promise((r) => setTimeout(r, 20));
    }
    if (srv.room.getStateSnapshot().phase === 'robber_steal') {
      const cand = srv.room.getStateSnapshot().robberCandidates[0];
      ownerClient.ws.send(JSON.stringify({ type: 'action', clientSeq: seq++, action: { type: 'stealCard', victimId: cand } }));
      await new Promise((r) => setTimeout(r, 20));
    }

    // Ensure owner has resources for a trade offer
    srv.room.getStateSnapshot().players[turnOwnerId].resources.lumber = 10;
    ownerClient.ws.send(
      JSON.stringify({
        type: 'action',
        clientSeq: seq++,
        action: { type: 'offerTrade', toPlayerIds: null, give: { lumber: 1 }, get: { ore: 1 } },
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(srv.room.getStateSnapshot().tradeOffers.length, 1);

    // Drop turnOwner mid-turn & mid-trade -> open trade cancelled automatically!
    ownerClient.ws.terminate();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(srv.room.getStateSnapshot().tradeOffers.length, 0);
    assert.equal(srv.room.getStateSnapshot().players[turnOwnerId].connected, false);

    // After skipDisconnectMs (250ms), another connected player skips turnOwner's turn
    await new Promise((r) => setTimeout(r, 260));
    const otherClient = clients.find((c) => c.welcome.playerId !== turnOwnerId)!;
    otherClient.ws.send(JSON.stringify({ type: 'skipTurn' }));
    await new Promise((r) => setTimeout(r, 30));
    assert.notEqual(srv.room.getStateSnapshot().phase, 'main');

    // Reconnect turnOwner -> lands back in seat with hand intact
    const rejoined = await connectWs(wsUrl, {
      type: 'hello',
      roomCode: 'droptest',
      playerToken: ownerClient.welcome.playerToken,
    });
    assert.equal(rejoined.welcome.playerId, turnOwnerId);
    assert.equal(rejoined.welcome.state.self?.resources.lumber, 10);

    // Test mid-discard auto-resolve when disconnected player has >7 cards:
    // Put another player disconnected with 10 cards and trigger discard state
    const p2Id = srv.room.getStateSnapshot().turnOrder[1];
    const p2Client = clients.find((c) => c.welcome.playerId === p2Id)!;
    srv.room.getStateSnapshot().players[p2Id].resources.grain = 10;
    p2Client.ws.terminate();
    await new Promise((r) => setTimeout(r, 30));

    // Force a discard phase check via room state? Better: verify auto-discard timer fires when discard phase starts
    const snap = srv.room.getStateSnapshot();
    snap.phase = 'discard';
    snap.discardRequired = { [p2Id]: 5 };
    snap.players[p2Id].connected = true; // trigger fresh disconnect with discardRequired active
    const p2Re = await connectWs(wsUrl, {
      type: 'hello',
      roomCode: 'droptest',
      playerToken: p2Client.welcome.playerToken,
    });
    p2Re.ws.terminate();
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(srv.room.getStateSnapshot().players[p2Id].resources.grain, 5);
    assert.equal(srv.room.getStateSnapshot().phase, 'robber_move');

    rejoined.ws.close();
    for (const c of clients) {
      if (c.ws.readyState === 1) c.ws.close();
    }
    console.log('   ✓ Mid-turn skip, mid-trade cancellation, mid-discard auto-resolve, and seat rejoin verified.');
  } finally {
    await srv.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await testSigkillPersistence();
  await testClientDropMidTradeAndTurn();
  console.log('\nAll resilience checks passed!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
