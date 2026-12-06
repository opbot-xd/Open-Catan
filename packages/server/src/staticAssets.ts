import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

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
  mtimeMs: number;
}

const staticCache = new Map<string, CachedStaticAsset>();

async function loadStaticAsset(
  targetFile: string,
  cacheControl: string,
  mtimeMs: number,
): Promise<CachedStaticAsset> {
  const cacheKey = `${targetFile}|${cacheControl}`;
  const existing = staticCache.get(cacheKey);
  if (existing && existing.mtimeMs === mtimeMs) return existing;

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
  const entry: CachedStaticAsset = { raw, gzip, br, contentType, cacheControl, mtimeMs };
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

export async function serveClientStaticRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  clientDistDir: string,
): Promise<void> {
  const reqPath = (req.url || '/').split('?')[0];
  const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let targetFile = path.join(clientDistDir, safeRel === '/' ? 'index.html' : safeRel);

  try {
    let stat = await fs.stat(targetFile);
    if (stat.isDirectory()) {
      targetFile = path.join(targetFile, 'index.html');
      stat = await fs.stat(targetFile);
    }
    const isImmutable =
      reqPath.startsWith('/assets/') && !reqPath.endsWith('/manifest.json');
    const cacheControl = isImmutable
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    const asset = await loadStaticAsset(targetFile, cacheControl, stat.mtimeMs);
    sendCachedAsset(req, res, asset);
  } catch {
    if (reqPath.startsWith('/assets/') || path.extname(reqPath) !== '') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Asset not found.');
      return;
    }
    // SPA fallback
    try {
      const indexFile = path.join(clientDistDir, 'index.html');
      const indexStat = await fs.stat(indexFile);
      const asset = await loadStaticAsset(indexFile, 'no-cache', indexStat.mtimeMs);
      sendCachedAsset(req, res, asset);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Client build not found. Run npm run build.');
    }
  }
}
