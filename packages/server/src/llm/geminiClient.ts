import type { LlmDecisionPrompt, LlmDecisionTier } from '@catan/shared';
import type {
  LlmChoiceResult,
  LlmDecisionProvider,
  LlmProviderDiagnostics,
} from './types.js';

export interface GeminiClientOptions {
  apiKeys: readonly string[];
  modelsByTier: Record<LlmDecisionTier, readonly string[]>;
  rpmLimit: number;
  minGapMs: number;
  timeoutMs: number;
  deepTimeoutMs: number;
  includeThoughts?: boolean;
  /** Automatically query GET /v1beta/models once to discover active models on this API key. */
  autoDiscoverModels?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponseJson {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

interface GeminiModelsListJson {
  models?: Array<{
    name?: string;
    supportedGenerationMethods?: string[];
  }>;
}

type RequestStyle = 'full' | 'no_thoughts_summary' | 'no_thinking' | 'plain_json';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const BLOCKED_BANTER_RE = /\b(hidden vp|victory point card|my hand has|i hold \d+|secret vp)\b/i;
const EXCLUDED_MODEL_RE =
  /embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|vision|learnlm|deep-research|nano-banana|image|exp-image|dialog|transcrib|bison|gecko/i;

export function sanitizeBanter(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length < 2) return undefined;
  if (BLOCKED_BANTER_RE.test(cleaned)) return undefined;
  return cleaned.length > 110 ? `${cleaned.slice(0, 107).trimEnd()}...` : cleaned;
}

export function buildThinkingConfig(
  model: string,
  tier: LlmDecisionTier,
  includeThoughts = false,
): Record<string, unknown> | undefined {
  const lower = model.toLowerCase();
  if (
    lower.startsWith('gemini-3') ||
    lower.startsWith('gemini-4') ||
    /^gemini-(helium|hydrogen|neon|carbon|argon)/i.test(lower)
  ) {
    const level = tier === 'deep' ? 'medium' : 'low';
    return {
      thinkingLevel: level,
      ...(includeThoughts ? { includeThoughts: true } : {}),
    };
  }
  if (lower.startsWith('gemini-2.5')) {
    const budget = tier === 'deep' ? 2048 : tier === 'tactical' ? 1024 : 512;
    return {
      thinkingBudget: budget,
      ...(includeThoughts ? { includeThoughts: true } : {}),
    };
  }
  return undefined;
}

function getMaxOutputTokens(tier: LlmDecisionTier): number {
  if (tier === 'deep') return 4096;
  if (tier === 'tactical') return 2560;
  return 1024;
}

/**
 * Ranks discovered `generateContent` models for free-tier Catan reasoning:
 * prefers newest Gemini 3+/4+ Flash thinking models first, then Flash-Lite / 2.5 Flash,
 * then Gemma 3 large instruction models as a zero-cost emergency fallback.
 */
export function rankDiscoveredModels(
  models: readonly string[],
  tier: LlmDecisionTier,
): string[] {
  const scoreModel = (rawName: string): number => {
    const m = rawName.toLowerCase();
    if (EXCLUDED_MODEL_RE.test(m)) return -1000;
    if (m.includes('1.0') || m.includes('1.5') || m.includes('2.0')) return -200;

    // Extract major.minor version if present (e.g., gemini-3.5-flash -> 3.5)
    const verMatch = m.match(/gemini-(\d+(?:\.\d+)?)/);
    const ver = verMatch ? Number(verMatch[1]) : 0;

    if (m.includes('flash') && !m.includes('lite')) {
      let s = 100 + ver * 25;
      if (m === 'gemini-flash-latest') s = 165;
      if (m.includes('preview')) s -= 3;
      return s;
    }
    if (m.includes('flash-lite') || (m.includes('flash') && m.includes('lite'))) {
      let s = (tier === 'quick' ? 115 : 85) + ver * 22;
      if (m === 'gemini-flash-lite-latest') s = tier === 'quick' ? 160 : 140;
      if (m.includes('preview')) s -= 3;
      return s;
    }
    if (m.includes('gemma-3-27b')) return 55;
    if (m.includes('gemma-3-12b')) return 45;
    if (m.includes('pro')) {
      // Pro models often have strict/paid-only free quotas -> try after Flash models
      return 30 + ver * 5;
    }
    return 10;
  };

  return [...new Set(models)]
    .filter((m) => scoreModel(m) > 0)
    .sort((a, b) => scoreModel(b) - scoreModel(a));
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseJsonChoice(
  text: string,
  optionCount: number,
  allowEndTurnAfter: boolean,
): { choiceIndex: number; endTurnAfter: boolean; banter?: string } | null {
  const trimmed = text.trim();
  const unwrapped = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    : trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    const match = unwrapped.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const rec = parsed as Record<string, unknown>;
  const rawChoice = rec.choice;
  const idx = typeof rawChoice === 'number' ? Math.trunc(rawChoice) : Number.NaN;
  if (!Number.isInteger(idx) || idx < 0 || idx >= optionCount) {
    return null;
  }

  return {
    choiceIndex: idx,
    endTurnAfter: allowEndTurnAfter && rec.endTurnAfter === true,
    banter: sanitizeBanter(rec.banter),
  };
}

/**
 * Native-fetch Gemini REST client with:
 * - Automatic live model discovery (`GET /v1beta/models`) merged with 3-tier reasoning waterfall
 * - Auto-selecting `thinkingLevel` (Gemini 3+) vs `thinkingBudget` (Gemini 2.5) + graceful 400 fallback
 * - Global sliding-window RPM limiter + minimum gap (with instant slot refund on 404/403!)
 * - Multi-key rotation & per-(key, model) cooldowns on 429/403/404
 * - Complete per-attempt diagnostics for DEV `/logs`
 */
export class GeminiDecisionProvider implements LlmDecisionProvider {
  private readonly apiKeys: string[];
  private readonly modelsByTier: Record<LlmDecisionTier, string[]>;
  private readonly rpmLimit: number;
  private readonly minGapMs: number;
  private readonly timeoutMs: number;
  private readonly deepTimeoutMs: number;
  private readonly includeThoughts: boolean;
  private readonly autoDiscoverModels: boolean;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  private readonly requestTimestamps: number[] = [];
  private readonly cooldownUntil = new Map<string, number>();
  private discoveredModels: string[] = [];
  private lastDiscoveryAt = 0;
  private discoveryPromise: Promise<void> | null = null;
  private rateLimits429 = 0;
  private lastError: string | undefined;
  private lastRequestAt = 0;
  private slotQueue: Promise<void> = Promise.resolve();
  private roundRobinKeyIdx = 0;

  constructor(options: GeminiClientOptions) {
    this.apiKeys = options.apiKeys.map((k) => k.trim()).filter(Boolean);
    this.modelsByTier = {
      deep: options.modelsByTier.deep.filter(Boolean),
      tactical: options.modelsByTier.tactical.filter(Boolean),
      quick: options.modelsByTier.quick.filter(Boolean),
    };
    this.rpmLimit = Math.max(1, options.rpmLimit);
    this.minGapMs = Math.max(0, options.minGapMs);
    this.timeoutMs = Math.max(1_000, options.timeoutMs);
    this.deepTimeoutMs = Math.max(this.timeoutMs, options.deepTimeoutMs);
    this.includeThoughts = Boolean(options.includeThoughts);
    this.autoDiscoverModels = options.autoDiscoverModels ?? true;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  isAvailable(): boolean {
    return this.apiKeys.length > 0;
  }

  getDiagnostics(): LlmProviderDiagnostics {
    const now = Date.now();
    while (this.requestTimestamps.length > 0 && now - this.requestTimestamps[0] >= 60_000) {
      this.requestTimestamps.shift();
    }
    const activeCooldowns: LlmProviderDiagnostics['activeCooldowns'] = [];
    for (const [key, until] of this.cooldownUntil.entries()) {
      if (until > now) {
        const sep = key.indexOf(':');
        const keyIndex = Number(key.slice(0, sep));
        const model = key.slice(sep + 1);
        activeCooldowns.push({
          keyIndex,
          model,
          remainingSec: Math.ceil((until - now) / 1000),
        });
      }
    }
    return {
      recentRpmCount: this.requestTimestamps.length,
      rpmLimit: this.rpmLimit,
      keyCount: this.apiKeys.length,
      activeCooldowns,
      rateLimits429: this.rateLimits429,
      ...(this.discoveredModels.length > 0 ? { discoveredModels: this.discoveredModels.slice(0, 10) } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  private cooldownKey(keyIdx: number, model: string): string {
    return `${keyIdx}:${model}`;
  }

  private isCooledDown(keyIdx: number, model: string, now: number): boolean {
    const until = this.cooldownUntil.get(this.cooldownKey(keyIdx, model)) ?? 0;
    return until > now;
  }

  private markCooldown(keyIdx: number, model: string, durationMs: number): void {
    this.cooldownUntil.set(this.cooldownKey(keyIdx, model), Date.now() + durationMs);
  }

  private async ensureModelsDiscovered(signal?: AbortSignal): Promise<void> {
    if (!this.autoDiscoverModels || !this.isAvailable()) return;
    if (Date.now() - this.lastDiscoveryAt < 30 * 60_000) return;

    if (!this.discoveryPromise) {
      this.discoveryPromise = (async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5_000);
        try {
          const url = `${this.baseUrl}?key=${encodeURIComponent(this.apiKeys[0])}&pageSize=100`;
          const res = await this.fetchImpl(url, { method: 'GET', signal: ctrl.signal });
          if (!res.ok) return;
          const json = (await res.json()) as GeminiModelsListJson;
          const names = (json.models ?? [])
            .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
            .map((m) => (m.name ?? '').replace(/^models\//, '').trim())
            .filter(Boolean);
          if (names.length > 0) {
            this.discoveredModels = rankDiscoveredModels(names, 'deep');
          }
        } catch {
          // Non-fatal: fall back to configured model list
        } finally {
          clearTimeout(timer);
          this.lastDiscoveryAt = Date.now();
          this.discoveryPromise = null;
        }
      })();
    }

    if (signal?.aborted) return;
    await this.discoveryPromise;
  }

  private resolveModelsForTier(tier: LlmDecisionTier): string[] {
    const configured = this.modelsByTier[tier];
    if (this.discoveredModels.length === 0) {
      return configured;
    }
    const discoveredSet = new Set(this.discoveredModels);
    // Keep configured models that actually exist on this key (or are 'latest' aliases),
    // then append any newly discovered ranked models for this tier!
    const validConfigured = configured.filter(
      (m) => discoveredSet.has(m) || m.endsWith('-latest'),
    );
    const rankedDiscovered = rankDiscoveredModels(this.discoveredModels, tier);
    return [...new Set([...validConfigured, ...rankedDiscovered])];
  }

  private async acquireRateLimitSlot(signal?: AbortSignal): Promise<number> {
    const prev = this.slotQueue;
    let release!: () => void;
    this.slotQueue = new Promise<void>((r) => {
      release = r;
    });

    await prev;
    try {
      while (true) {
        if (signal?.aborted) throw new Error('Aborted');
        const now = Date.now();
        while (this.requestTimestamps.length > 0 && now - this.requestTimestamps[0] >= 60_000) {
          this.requestTimestamps.shift();
        }

        const gapWait =
          this.lastRequestAt > 0 ? Math.max(0, this.minGapMs - (now - this.lastRequestAt)) : 0;
        const rpmWait =
          this.requestTimestamps.length >= this.rpmLimit
            ? Math.max(0, 60_000 - (now - this.requestTimestamps[0]) + 50)
            : 0;
        const waitMs = Math.max(gapWait, rpmWait);
        if (waitMs <= 0) {
          const ts = Date.now();
          this.lastRequestAt = ts;
          this.requestTimestamps.push(ts);
          return ts;
        }
        await sleepAbortable(waitMs, signal);
      }
    } finally {
      release();
    }
  }

  private refundRateLimitSlot(ts: number): void {
    const idx = this.requestTimestamps.lastIndexOf(ts);
    if (idx !== -1) this.requestTimestamps.splice(idx, 1);
    if (this.lastRequestAt === ts) {
      this.lastRequestAt =
        this.requestTimestamps.length > 0
          ? this.requestTimestamps[this.requestTimestamps.length - 1]
          : 0;
    }
  }

  private buildRequestBody(
    prompt: LlmDecisionPrompt,
    model: string,
    style: RequestStyle,
  ): Record<string, unknown> {
    const isGemma = model.toLowerCase().startsWith('gemma');
    if (style === 'plain_json' || isGemma) {
      return {
        contents: [
          {
            role: 'user',
            parts: [{ text: `${prompt.systemPrompt}\n\n${prompt.userPrompt}` }],
          },
        ],
        generationConfig: {
          temperature: prompt.tier === 'deep' ? 0.35 : 0.45,
          maxOutputTokens: 512,
        },
      };
    }

    const wantThinking = style === 'full' || style === 'no_thoughts_summary';
    const wantThoughtSummary = style === 'full' && this.includeThoughts;
    const thinkingConfig = wantThinking
      ? buildThinkingConfig(model, prompt.tier, wantThoughtSummary)
      : undefined;

    return {
      systemInstruction: {
        parts: [{ text: prompt.systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: prompt.tier === 'deep' ? 0.35 : 0.45,
        maxOutputTokens: getMaxOutputTokens(prompt.tier),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            choice: { type: 'INTEGER' },
            endTurnAfter: { type: 'BOOLEAN' },
            banter: { type: 'STRING' },
          },
          required: ['choice', 'banter'],
        },
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
    };
  }

  private async callModelOnce(
    keyIdx: number,
    model: string,
    prompt: LlmDecisionPrompt,
    style: RequestStyle,
    outerSignal?: AbortSignal,
  ): Promise<
    | { ok: true; result: LlmChoiceResult }
    | { ok: false; status: number; errSummary: string; nextStyle?: RequestStyle }
  > {
    const timeoutMs = prompt.tier === 'deep' ? this.deepTimeoutMs : this.timeoutMs;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onOuterAbort = () => ctrl.abort();
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
    const startedAt = Date.now();

    try {
      const apiKey = this.apiKeys[keyIdx];
      const url = `${this.baseUrl}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.buildRequestBody(prompt, model, style)),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        let errBody = '';
        try {
          errBody = await res.text();
        } catch {
          // ignore
        }
        const shortErr = errBody.replace(/\s+/g, ' ').trim().slice(0, 120);
        const errSummary = `${model}[k${keyIdx + 1}] HTTP ${res.status}${shortErr ? `: ${shortErr}` : ''}`;

        if (res.status === 429) {
          this.rateLimits429++;
          const retryAfterHeader = res.headers.get('retry-after');
          const retrySec = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
          const isDaily = /perday|daily|rpd/i.test(errBody);
          const cooldownMs =
            Number.isFinite(retrySec) && retrySec > 0
              ? Math.min(300_000, retrySec * 1000)
              : isDaily
                ? 15 * 60_000
                : 65_000;
          this.markCooldown(keyIdx, model, cooldownMs);
        } else if (res.status === 503 || res.status === 502) {
          this.markCooldown(keyIdx, model, 90_000);
        } else if (res.status === 404 || res.status === 403) {
          this.markCooldown(keyIdx, model, 60 * 60_000);
        } else if (res.status === 400) {
          if (style === 'full' && this.includeThoughts && /thought|thinking/i.test(errBody)) {
            return { ok: false, status: 400, errSummary, nextStyle: 'no_thoughts_summary' };
          }
          if ((style === 'full' || style === 'no_thoughts_summary') && /thinking|thought/i.test(errBody)) {
            return { ok: false, status: 400, errSummary, nextStyle: 'no_thinking' };
          }
          if (style !== 'plain_json' && /schema|mime|system|instruction|json/i.test(errBody)) {
            return { ok: false, status: 400, errSummary, nextStyle: 'plain_json' };
          }
        }
        return { ok: false, status: res.status, errSummary };
      }

      const json = (await res.json()) as GeminiResponseJson;
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const thoughts = parts
        .filter((p) => p.thought && typeof p.text === 'string')
        .map((p) => p.text ?? '')
        .join('\n')
        .trim();
      const nonThoughtText = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text ?? '')
        .join('\n')
        .trim();

      if (!nonThoughtText) {
        return { ok: false, status: 500, errSummary: `${model}[k${keyIdx + 1}] empty response` };
      }

      const parsed = parseJsonChoice(
        nonThoughtText,
        prompt.options.length,
        prompt.allowEndTurnAfter,
      );
      if (!parsed) {
        return {
          ok: false,
          status: 422,
          errSummary: `${model}[k${keyIdx + 1}] invalid JSON choice: ${nonThoughtText.slice(0, 80)}`,
        };
      }

      return {
        ok: true,
        result: {
          ...parsed,
          modelUsed: model,
          ...(thoughts ? { thoughts } : {}),
          rawResponse: nonThoughtText,
          latencyMs: Date.now() - startedAt,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        status: outerSignal?.aborted ? 499 : 504,
        errSummary: `${model}[k${keyIdx + 1}] ${msg.slice(0, 100)}`,
      };
    } finally {
      clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    }
  }

  async chooseOption(
    prompt: LlmDecisionPrompt,
    signal?: AbortSignal,
  ): Promise<LlmChoiceResult | null> {
    if (!this.isAvailable() || prompt.options.length === 0) return null;

    await this.ensureModelsDiscovered(signal);
    if (signal?.aborted) return null;

    const models = this.resolveModelsForTier(prompt.tier);
    if (models.length === 0) return null;

    const keyCount = this.apiKeys.length;
    const startKey = this.roundRobinKeyIdx % keyCount;
    this.roundRobinKeyIdx = (this.roundRobinKeyIdx + 1) % keyCount;
    const attemptErrors: string[] = [];

    for (const model of models) {
      for (let offset = 0; offset < keyCount; offset++) {
        if (signal?.aborted) return null;
        const keyIdx = (startKey + offset) % keyCount;
        if (this.isCooledDown(keyIdx, model, Date.now())) continue;

        let slotTs: number;
        try {
          slotTs = await this.acquireRateLimitSlot(signal);
        } catch {
          return null;
        }

        let style: RequestStyle = 'full';
        while (true) {
          const attempt = await this.callModelOnce(keyIdx, model, prompt, style, signal);
          if (attempt.ok) {
            return attempt.result;
          }
          if (attempt.status === 499 || signal?.aborted) {
            this.refundRateLimitSlot(slotTs);
            return null;
          }
          attemptErrors.push(attempt.errSummary);

          // Non-quota failures (404/403/400/503/502) didn't consume RPM -> refund slot for 0ms failover!
          if (
            attempt.status === 404 ||
            attempt.status === 403 ||
            attempt.status === 400 ||
            attempt.status === 503 ||
            attempt.status === 502
          ) {
            this.refundRateLimitSlot(slotTs);
          }

          if (attempt.nextStyle) {
            style = attempt.nextStyle;
            continue;
          }
          break;
        }
      }
    }

    if (attemptErrors.length > 0) {
      this.lastError = attemptErrors.slice(0, 4).join(' | ');
    }
    return null;
  }
}
