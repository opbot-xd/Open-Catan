import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  roomCode: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  debugMinPlayers: number;
  trustProxy: boolean;
  authMaxFailures: number;
  authWindowMs: number;
  authLockoutMs: number;
  authGlobalMaxFailures: number;
  maxWsPayloadBytes: number;
  unauthTimeoutMs: number;
  persistDebounceMs: number;
  skipDisconnectMs: number;
  autoDiscardMs: number;
  sbpAutoSkipMs: number;
  heartbeatCheckMs: number;
  heartbeatDropMs: number;
  botActionDelayMs: number;
  botTradeResponseMs: number;
  botTradeWaitMs: number;
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const botActionDelayMs = Math.max(
    0,
    overrides.botActionDelayMs ?? Number(process.env.BOT_ACTION_DELAY_MS ?? 1_750),
  );
  const botTradeResponseMs = Math.max(
    0,
    overrides.botTradeResponseMs ??
      (overrides.botActionDelayMs !== undefined
        ? Math.round(botActionDelayMs * 1.8)
        : Number(process.env.BOT_TRADE_RESPONSE_MS ?? 3_200)),
  );
  const botTradeWaitMs = Math.max(
    0,
    overrides.botTradeWaitMs ?? Number(process.env.BOT_TRADE_WAIT_MS ?? 8_000),
  );

  return {
    roomCode: process.env.ROOM_CODE || 'changeme',
    port: Number(process.env.PORT || 8080),
    dataDir: path.resolve(process.env.DATA_DIR || './data'),
    publicUrl: process.env.PUBLIC_URL || 'http://localhost:8080',
    debugMinPlayers: Math.max(1, Math.min(8, Number(process.env.DEBUG_MIN_PLAYERS || 3))),
    trustProxy: process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1',
    authMaxFailures: 20,
    authWindowMs: 5 * 60_000,
    authLockoutMs: 5 * 60_000,
    authGlobalMaxFailures: 100,
    maxWsPayloadBytes: 64 * 1024,
    unauthTimeoutMs: 10_000,
    persistDebounceMs: 120,
    skipDisconnectMs: 60_000,
    autoDiscardMs: 20_000,
    sbpAutoSkipMs: 1_500,
    heartbeatCheckMs: 3_000,
    heartbeatDropMs: 9_000,
    ...overrides,
    botActionDelayMs,
    botTradeResponseMs,
    botTradeWaitMs,
  };
}
