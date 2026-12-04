import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  roomCode: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  debugMinPlayers: number;
  persistDebounceMs: number;
  skipDisconnectMs: number;
  autoDiscardMs: number;
  sbpAutoSkipMs: number;
  heartbeatCheckMs: number;
  heartbeatDropMs: number;
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    roomCode: process.env.ROOM_CODE || 'changeme',
    port: Number(process.env.PORT || 8080),
    dataDir: path.resolve(process.env.DATA_DIR || './data'),
    publicUrl: process.env.PUBLIC_URL || 'http://localhost:8080',
    debugMinPlayers: Math.max(1, Math.min(8, Number(process.env.DEBUG_MIN_PLAYERS || 3))),
    persistDebounceMs: 120,
    skipDisconnectMs: 60_000,
    autoDiscardMs: 20_000,
    sbpAutoSkipMs: 1_500,
    heartbeatCheckMs: 3_000,
    heartbeatDropMs: 9_000,
    ...overrides,
  };
}
