import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  roomCode: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  devMode: boolean;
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
  geminiApiKeys: string[];
  geminiModelsDeep: string[];
  geminiModelsTactical: string[];
  geminiModelsQuick: string[];
  geminiRpmLimit: number;
  geminiMinGapMs: number;
  geminiMaxBots: number;
  geminiTimeoutMs: number;
  geminiDeepTimeoutMs: number;
}

function parseCsvEnv(raw: string | undefined, fallback: readonly string[]): string[] {
  if (!raw) return [...fallback];
  const parsed = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...fallback];
}

function parseGeminiKeys(): string[] {
  const multi = process.env.GEMINI_API_KEYS;
  const single = process.env.GEMINI_API_KEY;
  const raw = [multi, single].filter(Boolean).join(',');
  return raw
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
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
    devMode:
      overrides.devMode ??
      (process.env.DEV === 'true' || process.env.DEV === '1'),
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
    geminiApiKeys: overrides.geminiApiKeys ?? parseGeminiKeys(),
    geminiModelsDeep:
      overrides.geminiModelsDeep ??
      parseCsvEnv(process.env.GEMINI_MODELS_DEEP, [
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3-flash-preview',
        'gemini-3.1-flash-lite-preview',
      ]),
    geminiModelsTactical:
      overrides.geminiModelsTactical ??
      parseCsvEnv(process.env.GEMINI_MODELS_TACTICAL, [
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3-flash-preview',
        'gemini-3.1-flash-lite-preview',
      ]),
    geminiModelsQuick:
      overrides.geminiModelsQuick ??
      parseCsvEnv(process.env.GEMINI_MODELS_QUICK, [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite-preview',
        'gemini-3-flash-preview',
        'gemini-4-hydrogen',
      ]),
    geminiRpmLimit: Math.max(
      1,
      overrides.geminiRpmLimit ?? Number(process.env.GEMINI_RPM_LIMIT ?? 8),
    ),
    geminiMinGapMs: Math.max(
      0,
      overrides.geminiMinGapMs ?? Number(process.env.GEMINI_MIN_GAP_MS ?? 4_000),
    ),
    geminiMaxBots: Math.max(
      0,
      overrides.geminiMaxBots ?? Number(process.env.GEMINI_MAX_BOTS ?? 2),
    ),
    geminiTimeoutMs: Math.max(
      1_000,
      overrides.geminiTimeoutMs ?? Number(process.env.GEMINI_TIMEOUT_MS ?? 18_000),
    ),
    geminiDeepTimeoutMs: Math.max(
      2_000,
      overrides.geminiDeepTimeoutMs ?? Number(process.env.GEMINI_DEEP_TIMEOUT_MS ?? 30_000),
    ),
  };
}
