import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { SHARED_VERSION } from '@catan/shared';
import { loadConfig, type ServerConfig } from './config.js';
import { RoomPersistence } from './persist.js';
import { GameRoom } from './room.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = path.resolve(__dirname, '../../client/dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface CatanServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  room: GameRoom;
  port: number;
  close: () => Promise<void>;
}

export async function createCatanServer(
  overrides: Partial<ServerConfig> = {},
): Promise<CatanServerHandle> {
  const config = loadConfig(overrides);
  const persistence = new RoomPersistence(config.dataDir, config.persistDebounceMs);
  const restored = await persistence.load();
  const room = new GameRoom(config, persistence, restored);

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

    // Serve static files from packages/client/dist
    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    let targetFile = path.join(CLIENT_DIST_DIR, safeRel === '/' ? 'index.html' : safeRel);

    try {
      const stat = await fs.stat(targetFile);
      if (stat.isDirectory()) {
        targetFile = path.join(targetFile, 'index.html');
      }
      const data = await fs.readFile(targetFile);
      const ext = path.extname(targetFile).toLowerCase();
      const isImmutable =
        reqPath.startsWith('/assets/') && !reqPath.endsWith('/manifest.json');
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': isImmutable
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      });
      res.end(data);
    } catch {
      // SPA fallback
      try {
        const indexHtml = await fs.readFile(path.join(CLIENT_DIST_DIR, 'index.html'));
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(indexHtml);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Client build not found. Run npm run build.');
      }
    }
  });

  const wss = new WebSocketServer({
    server,
    perMessageDeflate: false,
  });

  wss.on('connection', (ws, req) => {
    req.socket.setNoDelay(true);
    room.attachSocket(ws);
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
