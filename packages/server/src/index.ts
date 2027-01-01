import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { SHARED_VERSION } from '@catan/shared';
import { loadConfig, type ServerConfig } from './config.js';
import type { LlmDecisionProvider } from './llm/types.js';
import { RoomPersistence } from './persist.js';
import { GameRoom } from './room.js';
import { getClientIp } from './room/authRateLimiter.js';
import { serveClientStaticRequest } from './staticAssets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = path.resolve(__dirname, '../../client/dist');

export interface CatanServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  room: GameRoom;
  port: number;
  close: () => Promise<void>;
}

export interface CreateCatanServerOptions {
  llmProvider?: LlmDecisionProvider;
}

export async function createCatanServer(
  overrides: Partial<ServerConfig> = {},
  options: CreateCatanServerOptions = {},
): Promise<CatanServerHandle> {
  const config = loadConfig(overrides);
  const persistence = new RoomPersistence(config.dataDir, config.persistDebounceMs);
  const restored = await persistence.load();
  const room = new GameRoom(config, persistence, restored, options.llmProvider);

  const server = http.createServer(async (req, res) => {
    const reqPath = (req.url || '/').split('?')[0];

    if (reqPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          version: SHARED_VERSION,
          phase: room.getStateSnapshot().phase,
          players: Object.keys(room.getStateSnapshot().players).length,
          stateVersion: room.getStateSnapshot().stateVersion,
        }),
      );
      return;
    }

    await serveClientStaticRequest(req, res, CLIENT_DIST_DIR);
  });

  const wss = new WebSocketServer({
    server,
    perMessageDeflate: false,
    maxPayload: config.maxWsPayloadBytes,
  });

  wss.on('connection', (ws, req) => {
    req.socket.setNoDelay(true);
    room.attachSocket(ws, getClientIp(req, config.trustProxy));
  });

  const hbInterval = setInterval(() => {
    room.sweepHeartbeats();
  }, config.heartbeatCheckMs);

  await new Promise<void>((resolve) => {
    server.listen(config.port, () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;

  const close = async () => {
    clearInterval(hbInterval);
    room.dispose();
    await room.flushPersist();
    await new Promise<void>((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  };

  return { server, wss, room, port: actualPort, close };
}

const isEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('index.ts'));

if (isEntry) {
  createCatanServer()
    .then((handle) => {
      console.log(`[catan-server] listening on http://localhost:${handle.port}`);
      const shutdown = async () => {
        console.log('[catan-server] shutting down, flushing snapshot...');
        await handle.close();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
    })
    .catch((err) => {
      console.error('[catan-server] fatal startup error:', err);
      process.exit(1);
    });
}
