import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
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

const gzipAsync = promisify(zlib.gzip);
const brotliAsync = promisify(zlib.brotliCompress);
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg']);

interface CachedStaticAsset {
  raw: Buffer;
  gzip?: Buffer;
  br?: Buffer;
  contentType: string;
  cacheControl: string;
}

const staticCache = new Map<string, CachedStaticAsset>();

async function loadStaticAsset(
  targetFile: string,
  cacheControl: string,
): Promise<CachedStaticAsset> {
  const cacheKey = `${targetFile}|${cacheControl}`;
  const existing = staticCache.get(cacheKey);
  if (existing) return existing;

  const raw = await fs.readFile(targetFile);
  const ext = path.extname(targetFile).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  let gzip: Buffer | undefined;
  let br: Buffer | undefined;
  if (COMPRESSIBLE_EXTS.has(ext) && raw.length >= 1024) {
    [br, gzip] = await Promise.all([
      brotliAsync(raw, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
      }),
      gzipAsync(raw, { level: 6 }),
    ]);
  }
  const entry: CachedStaticAsset = { raw, gzip, br, contentType, cacheControl };
  staticCache.set(cacheKey, entry);
  return entry;
}

function sendCachedAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  asset: CachedStaticAsset,
): void {
  const accept = req.headers['accept-encoding'];
  const acceptStr = Array.isArray(accept) ? accept.join(',') : (accept ?? '');
  let body = asset.raw;
  let encoding: string | undefined;
  if (asset.br && /\bbr\b/i.test(acceptStr)) {
    body = asset.br;
    encoding = 'br';
  } else if (asset.gzip && /\bgzip\b/i.test(acceptStr)) {
    body = asset.gzip;
    encoding = 'gzip';
  }

  const headers: http.OutgoingHttpHeaders = {
    'Content-Type': asset.contentType,
    'Cache-Control': asset.cacheControl,
    'Content-Length': body.length,
    Vary: 'Accept-Encoding',
  };
  if (encoding) headers['Content-Encoding'] = encoding;

  res.writeHead(200, headers);
  res.end(body);
}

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
      const isImmutable =
        reqPath.startsWith('/assets/') && !reqPath.endsWith('/manifest.json');
      const cacheControl = isImmutable
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';
      const asset = await loadStaticAsset(targetFile, cacheControl);
      sendCachedAsset(req, res, asset);
    } catch {
      // SPA fallback
      try {
        const asset = await loadStaticAsset(path.join(CLIENT_DIST_DIR, 'index.html'), 'no-cache');
        sendCachedAsset(req, res, asset);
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
