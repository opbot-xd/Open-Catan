import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  applyClientPatch,
  type ClientGameState,
  type ClientMessage,
  type LlmDecisionPrompt,
  type ServerMessage,
} from '@catan/shared';
import { createCatanServer, type CatanServerHandle } from '../src/index.js';
import {
  buildThinkingConfig,
  GeminiDecisionProvider,
  rankDiscoveredModels,
  sanitizeBanter,
} from '../src/llm/geminiClient.js';
import type { LlmChoiceResult, LlmDecisionProvider } from '../src/llm/types.js';

interface TestClient {
  ws: WebSocket;
  playerId: string | null;
  welcome: Extract<ServerMessage, { type: 'welcome' }>;
  state: ClientGameState;
  lastVersion: number;
  botStatuses: Array<Extract<ServerMessage, { type: 'botStatus' }>>;
  close: () => Promise<void>;
}

async function connectClient(
  url: string,
  roomCode: string,
  name: string,
): Promise<TestClient> {
  const ws = new WebSocket(url, { perMessageDeflate: false });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  const ref: { current: TestClient | null } = { current: null };
  const welcome = await new Promise<Extract<ServerMessage, { type: 'welcome' }>>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Timeout waiting for welcome')), 3000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      if (!ref.current) {
        if (msg.type === 'welcome') {
          clearTimeout(t);
          resolve(msg);
        }
        return;
      }
      const c = ref.current;
      if (msg.type === 'snapshot') {
        c.state = msg.state;
        c.lastVersion = msg.state.stateVersion;
      } else if (msg.type === 'events') {
        c.state = applyClientPatch(c.state, msg.patch);
        c.lastVersion = msg.stateVersion;
      } else if (msg.type === 'presence') {
        c.state = { ...c.state, players: msg.players, stateVersion: msg.stateVersion };
        c.lastVersion = msg.stateVersion;
      } else if (msg.type === 'botStatus') {
        c.botStatuses.push(msg);
      }
    });
    ws.send(JSON.stringify({ type: 'hello', roomCode, name } satisfies ClientMessage));
  });

  const client: TestClient = {
    ws,
    playerId: welcome.playerId,
    welcome,
    state: welcome.state,
    lastVersion: welcome.state.stateVersion,
    botStatuses: [],
    close: async () => {
      if (ws.readyState === WebSocket.CLOSED) return;
      await new Promise<void>((resolve) => {
        ws.once('close', () => resolve());
        ws.close();
      });
    },
  };
  ref.current = client;
  return client;
}

function sendMsg(client: TestClient, msg: ClientMessage): void {
  client.ws.send(JSON.stringify(msg));
}

async function waitFor(predicate: () => boolean, timeoutMs = 12_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Gemini LLM Bot Provider & Room Integration', () => {
  const handles: CatanServerHandle[] = [];
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const h of handles.splice(0)) await h.close();
    for (const d of tmpDirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
  });

  it('auto-selects thinkingLevel for Gemini 3+ and thinkingBudget for Gemini 2.5, captures thoughts, and rotates keys/models on 429', async () => {
    expect(buildThinkingConfig('gemini-3-flash-preview', 'deep')).toEqual({ thinkingLevel: 'medium' });
    expect(buildThinkingConfig('gemini-3-flash-preview', 'tactical')).toEqual({ thinkingLevel: 'low' });
    expect(buildThinkingConfig('gemini-3-flash-preview', 'quick', true)).toEqual({
      thinkingLevel: 'low',
      includeThoughts: true,
    });
    expect(buildThinkingConfig('gemini-2.5-flash', 'deep')).toEqual({ thinkingBudget: 2048 });
    expect(buildThinkingConfig('gemini-2.5-flash', 'tactical')).toEqual({ thinkingBudget: 1024 });
    expect(buildThinkingConfig('gemini-2.5-flash-lite', 'quick', true)).toEqual({
      thinkingBudget: 512,
      includeThoughts: true,
    });
    expect(sanitizeBanter('Nice roll!\nLet us trade.')).toBe('Nice roll! Let us trade.');
    expect(sanitizeBanter('My hand has 3 hidden VP cards')).toBeUndefined();

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, body });

      // 1st call: key1 on gemini-3-flash-preview returns 429 -> rotate to key2!
      if (calls.length === 1) {
        return new Response('quota exceeded', { status: 429 });
      }
      // 2nd call: key2 on gemini-3-flash-preview returns 404 -> step down to gemini-2.5-flash!
      if (calls.length === 2) {
        return new Response('not found', { status: 404 });
      }
      // 3rd call: gemini-2.5-flash returns thought part + final JSON part!
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: 'Let me think about Ore and Wheat...' },
                  { text: JSON.stringify({ choice: 1, endTurnAfter: true, banter: 'City time!' }) },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const provider = new GeminiDecisionProvider({
      apiKeys: ['key_one', 'key_two'],
      modelsByTier: {
        deep: ['gemini-3-flash-preview', 'gemini-2.5-flash'],
        tactical: ['gemini-2.5-flash'],
        quick: ['gemini-2.5-flash-lite'],
      },
      rpmLimit: 30,
      minGapMs: 0,
      timeoutMs: 3000,
      deepTimeoutMs: 5000,
      autoDiscoverModels: false,
      fetchImpl: mockFetch,
    });

    const dummyPrompt: LlmDecisionPrompt = {
      tier: 'deep',
      phase: 'main',
      allowEndTurnAfter: true,
      options: [
        { index: 0, label: 'Option 0', actions: [{ type: 'endTurn' }], isEndAction: true },
        { index: 1, label: 'Option 1', actions: [{ type: 'buyDevCard' }] },
      ],
      systemPrompt: 'sys',
      userPrompt: 'usr',
    };

    const result = await provider.chooseOption(dummyPrompt);
    expect(result).toMatchObject({
      choiceIndex: 1,
      endTurnAfter: true,
      banter: 'City time!',
      modelUsed: 'gemini-2.5-flash',
      thoughts: 'Let me think about Ore and Wheat...',
    });
    expect(provider.getDiagnostics().rateLimits429).toBe(1);
    expect(calls).toHaveLength(3);
    expect(calls[0].url).toContain('gemini-3-flash-preview');
    expect((calls[0].body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      thinkingLevel: 'medium',
    });
    expect(calls[2].url).toContain('gemini-2.5-flash');
    expect((calls[2].body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      thinkingBudget: 2048,
    });
  });

  it('auto-discovers active models from /v1beta/models, refunds rate-limit slot on 404 (0ms switch), and logs all attempt errors', async () => {
    expect(
      rankDiscoveredModels(
        [
          'gemini-2.5-flash-tts',
          'text-embedding-004',
          'gemini-2.5-pro',
          'gemini-3.1-flash-lite-preview',
          'gemini-3-flash-preview',
          'gemma-3-27b-it',
        ],
        'deep',
      ),
    ).toEqual([
      'gemini-3-flash-preview',
      'gemini-3.1-flash-lite-preview',
      'gemma-3-27b-it',
      'gemini-2.5-pro',
    ]);

    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      if (init?.method === 'GET') {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.1-flash-lite-preview', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/imagen-3.0', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('gemini-3-flash-preview')) {
        return new Response('model not found for new users', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify({ choice: 0, endTurnAfter: false, banter: 'Discovered!' }) }] } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const provider = new GeminiDecisionProvider({
      apiKeys: ['key_one'],
      modelsByTier: {
        deep: ['gemini-2.5-flash-lite'], // retired -> filtered out once discovery runs!
        tactical: ['gemini-2.5-flash-lite'],
        quick: ['gemini-2.5-flash-lite'],
      },
      rpmLimit: 8,
      minGapMs: 4_000, // 4s gap: 404 refund ensures instant failover without 4s sleep!
      timeoutMs: 3_000,
      deepTimeoutMs: 5_000,
      autoDiscoverModels: true,
      fetchImpl: mockFetch,
    });

    const t0 = Date.now();
    const res = await provider.chooseOption({
      tier: 'deep',
      phase: 'setup',
      allowEndTurnAfter: false,
      options: [{ index: 0, label: 'Spot 0', actions: [{ type: 'endTurn' }] }],
      systemPrompt: 'sys',
      userPrompt: 'usr',
    });
    const elapsed = Date.now() - t0;

    expect(res?.modelUsed).toBe('gemini-3.1-flash-lite-preview');
    expect(res?.banter).toBe('Discovered!');
    // Must switch past 404 immediately (well under 4000ms minGapMs!)
    expect(elapsed).toBeLessThan(1500);
    expect(provider.getDiagnostics().discoveredModels).toContain('gemini-3.1-flash-lite-preview');
    expect(seenUrls.some((u) => u.includes('gemini-2.5-flash-lite'))).toBe(false);
  });

  it('enforces lobby geminiMaxBots cap, plays a full automated game with a Gemini bot + banter, and falls back gracefully on provider outage', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-llm-bot-'));
    tmpDirs.push(tmpDir);

    let llmCalls = 0;
    let simulateOutage = false;
    const mockProvider: LlmDecisionProvider = {
      isAvailable: () => true,
      chooseOption: async (prompt): Promise<LlmChoiceResult | null> => {
        llmCalls++;
        if (simulateOutage) return null;
        // Pick first non-end option if available, else 0; emit banter on first few calls
        return {
          choiceIndex: 0,
          endTurnAfter: prompt.allowEndTurnAfter,
          banter: llmCalls <= 2 ? 'Bold strategy on this board!' : undefined,
          modelUsed: 'mock-gemini',
          thoughts: 'Mock reasoning chain: maximize Ore and Wheat pips.',
        };
      },
    };

    const srv = await createCatanServer(
      {
        port: 0,
        roomCode: 'llm-room',
        dataDir: tmpDir,
        devMode: true,
        debugMinPlayers: 3,
        botActionDelayMs: 6,
        botTradeResponseMs: 12,
        botTradeWaitMs: 30,
        geminiMaxBots: 1,
      },
      { llmProvider: mockProvider },
    );
    handles.push(srv);

    const url = `ws://127.0.0.1:${srv.port}/ws`;
    const host = await connectClient(url, 'llm-room', 'Host');

    try {
      expect(host.welcome.llmBotsAvailable).toBe(true);
    expect(host.welcome.maxLlmBots).toBe(1);

    // Add 1 Gemini bot + try adding a 2nd (should be rejected by geminiMaxBots=1 cap!)
    sendMsg(host, { type: 'addBot', botKind: 'llm' });
    await waitFor(() => Object.keys(host.state.players).length === 2);
    const llmBots = Object.values(host.state.players).filter((p) => p.isBot && p.botKind === 'llm');
    expect(llmBots).toHaveLength(1);

    sendMsg(host, { type: 'addBot', botKind: 'llm' });
    await new Promise((r) => setTimeout(r, 40));
    expect(Object.values(host.state.players).filter((p) => p.isBot && p.botKind === 'llm')).toHaveLength(1);

    // Add 1 regular smart bot + lower targetVP to 8 for fast end-to-end verification
    sendMsg(host, { type: 'addBot', botKind: 'smart' });
    await waitFor(() => Object.keys(host.state.players).length === 3);
    sendMsg(host, { type: 'lobbySettings', settings: { targetVP: 8, boardSize: 'standard' } });
    await new Promise((r) => setTimeout(r, 30));

    // Also add 1 more smart bot and let bots + host play! Actually have host ready & start, then drive host actions via smart bot or kick?
    // Even cleaner: drive host in this test loop until gameover while LLM bot uses mockProvider (then simulate outage mid-game!)
    sendMsg(host, { type: 'ready', ready: true });
    await new Promise((r) => setTimeout(r, 20));
    sendMsg(host, { type: 'startGame' });
    await waitFor(() => host.state.phase === 'order_roll' || host.state.phase === 'setup');

    const { chooseSmartBotAction, createBotMemory, getActivePlayerId } = await import('@catan/shared');
    const hostMem = createBotMemory();
    let seq = 1;
    let lastActedVer = -1;

    await waitFor(() => {
      if (llmCalls >= 5 && !simulateOutage) {
        // Trigger simulated total Gemini outage mid-game to prove seamless fallback!
        simulateOutage = true;
      }
      if (host.state.phase === 'gameover') return true;
      if (host.lastVersion !== lastActedVer) {
        const selfId = host.playerId!;
        const needsHost =
          getActivePlayerId(host.state) === selfId ||
          (host.state.phase === 'discard' && (host.state.discardRequired[selfId] ?? 0) > 0) ||
          (host.state.phase === 'main' &&
            host.state.tradeOffers.some(
              (o) =>
                o.fromPlayerId !== selfId &&
                !o.declinedBy.includes(selfId) &&
                (!o.toPlayerIds || o.toPlayerIds.includes(selfId)),
            ));
        if (needsHost) {
          const act = chooseSmartBotAction(host.state, selfId, hostMem);
          if (act) {
            lastActedVer = host.lastVersion;
            sendMsg(host, { type: 'action', clientSeq: seq++, action: act });
          }
        }
      }
      return false;
    }, 25_000);

    expect(host.state.phase).toBe('gameover');
    expect(host.state.winnerId).toBeTruthy();
    expect(llmCalls).toBeGreaterThanOrEqual(5);
    expect(host.botStatuses.some((s) => s.thinking === true)).toBe(true);
    expect(host.botStatuses.some((s) => s.banter === 'Bold strategy on this board!')).toBe(true);

    // Verify DEV /logs route returns HTML inspector + JSON telemetry with captured thoughts & prompts!
    const htmlRes = await fetch(`http://127.0.0.1:${srv.port}/logs`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('Catan Gemini Bot Inspector (DEV /logs)');
    expect(html).toContain('Mock reasoning chain: maximize Ore and Wheat pips.');

    const jsonRes = await fetch(`http://127.0.0.1:${srv.port}/logs?format=json`);
    expect(jsonRes.status).toBe(200);
    const logData = (await jsonRes.json()) as {
      stats: { llmCallsOk: number; fallbacks: number; zeroChoiceSkips: number };
      entries: Array<{ status: string; userPrompt?: string }>;
    };
    expect(logData.stats.llmCallsOk).toBeGreaterThanOrEqual(4);
    expect(logData.stats.fallbacks).toBeGreaterThanOrEqual(1);
    expect(logData.stats.zeroChoiceSkips).toBeGreaterThanOrEqual(1);
      expect(logData.entries.some((e) => e.userPrompt?.includes('=== FULL BOARD HEX MAP ==='))).toBe(true);
      expect(logData.entries.some((e) => e.userPrompt?.includes('=== GRANDMASTER ALGO ENGINE ADVISOR'))).toBe(true);
    } finally {
      await host.close();
    }
  });

  it('returns 404 on /logs when DEV mode is disabled', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'catan-no-dev-'));
    tmpDirs.push(tmpDir);
    const srv = await createCatanServer({
      port: 0,
      roomCode: 'prod-room',
      dataDir: tmpDir,
      devMode: false,
    });
    handles.push(srv);

    const res = await fetch(`http://127.0.0.1:${srv.port}/logs`);
    expect(res.status).toBe(404);
  });
});
