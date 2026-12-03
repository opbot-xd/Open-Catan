import path from 'node:path';
import dotenv from 'dotenv';
import type { IceServerConfig } from '@catan/shared';

dotenv.config();

export interface ServerConfig {
  roomCode: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  stunUrls: string[];
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
  debugMinPlayers: number;
  persistDebounceMs: number;
  skipDisconnectMs: number;
  autoDiscardMs: number;
  sbpAutoSkipMs: number;
  heartbeatCheckMs: number;
  heartbeatDropMs: number;
}

function splitUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    roomCode: process.env.ROOM_CODE || 'changeme',
    port: Number(process.env.PORT || 8080),
    dataDir: path.resolve(process.env.DATA_DIR || './data'),
    publicUrl: process.env.PUBLIC_URL || 'http://localhost:8080',
    stunUrls: splitUrls(process.env.STUN_URLS || 'stun:stun.l.google.com:19302'),
    turnUrls: splitUrls(process.env.TURN_URLS),
    turnUsername: process.env.TURN_USERNAME || '',
    turnCredential: process.env.TURN_CREDENTIAL || '',
    debugMinPlayers: Math.max(1, Math.min(6, Number(process.env.DEBUG_MIN_PLAYERS || 3))),
    persistDebounceMs: 120,
    skipDisconnectMs: 60_000,
    autoDiscardMs: 20_000,
    sbpAutoSkipMs: 1_500,
    heartbeatCheckMs: 3_000,
    heartbeatDropMs: 9_000,
    ...overrides,
  };
}

export function buildIceServers(cfg: ServerConfig): IceServerConfig[] {
  const servers: IceServerConfig[] = [];
  if (cfg.stunUrls.length > 0) {
    servers.push({ urls: cfg.stunUrls });
  }
  if (cfg.turnUrls.length > 0) {
    servers.push({
      urls: cfg.turnUrls,
      ...(cfg.turnUsername ? { username: cfg.turnUsername } : {}),
      ...(cfg.turnCredential ? { credential: cfg.turnCredential } : {}),
    });
  }
  return servers;
}
