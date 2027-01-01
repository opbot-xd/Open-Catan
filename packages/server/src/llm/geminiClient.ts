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

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const BLOCKED_BANTER_RE = /\b(hidden vp|victory point card|my hand has|i hold \d+|secret vp)\b/i;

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
  if (lower.startsWith('gemini-3') || lower.startsWith('gemini-4')) {
    const level = tier === 'deep' ? 'high' : tier === 'tactical' ? 'medium' : 'low';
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
 * - 3-tier reasoning waterfall (auto-selecting `thinkingLevel` vs `thinkingBudget`)
 * - Global sliding-window RPM rate limiter + minimum inter-request gap
 * - Multi-key rotation & per-(key, model) cooldowns on 429/403/404
 * - AbortSignal + per-request timeout safety
 */
export class GeminiDecisionProvider implements LlmDecisionProvider {
  private readonly apiKeys: string[];
  private readonly modelsByTier: Record<LlmDecisionTier, string[]>;
  private readonly rpmLimit: number;
  private readonly minGapMs: number;
  private readonly timeoutMs: number;
  private readonly deepTimeoutMs: number;
  private readonly includeThoughts: boolean;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  private readonly requestTimestamps: number[] = [];
  private readonly cooldownUntil = new Map<string, number>();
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

  private async acquireRateLimitSlot(signal?: AbortSignal): Promise<void> {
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
        // Prune timestamps older than 60s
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
          return;
        }
        await sleepAbortable(waitMs, signal);
      }
    } finally {
      release();
    }
  }

  private buildRequestBody(
    prompt: LlmDecisionPrompt,
    model: string,
    includeThinking: boolean,
  ): Record<string, unknown> {
    const thinkingConfig = includeThinking
      ? buildThinkingConfig(model, prompt.tier, this.includeThoughts)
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
          required: ['choice'],
        },
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
    };
  }

  private async callModelOnce(
    keyIdx: number,
    model: string,
    prompt: LlmDecisionPrompt,
    includeThinking: boolean,
    outerSignal?: AbortSignal,
  ): Promise<{ ok: true; result: LlmChoiceResult } | { ok: false; status: number; retryWithoutThinking?: boolean }> {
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
        body: JSON.stringify(this.buildRequestBody(prompt, model, includeThinking)),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        let errBody = '';
        try {
          errBody = await res.text();
        } catch {
          // ignore
        }
        if (res.status === 429) {
          this.rateLimits429++;
          const retryAfterHeader = res.headers.get('retry-after');
          const retrySec = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
          const isDaily = /perday|daily|rpd/i.test(errBody);
          const cooldownMs = Number.isFinite(retrySec) && retrySec > 0
            ? Math.min(300_000, retrySec * 1000)
            : isDaily
              ? 15 * 60_000
              : 65_000;
          this.markCooldown(keyIdx, model, cooldownMs);
        } else if (res.status === 404 || res.status === 403) {
          this.markCooldown(keyIdx, model, 60 * 60_000);
        } else if (res.status === 400 && includeThinking && /thinking|thought/i.test(errBody)) {
          return { ok: false, status: 400, retryWithoutThinking: true };
        }
        const shortErr = errBody.replace(/\s+/g, ' ').trim().slice(0, 140);
        this.lastError = `${model} [key#${keyIdx + 1}] HTTP ${res.status}${shortErr ? `: ${shortErr}` : ''}`;
        return { ok: false, status: res.status };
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
        return { ok: false, status: 500 };
      }

      const parsed = parseJsonChoice(
        nonThoughtText,
        prompt.options.length,
        prompt.allowEndTurnAfter,
      );
      if (!parsed) {
        return { ok: false, status: 422 };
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
      if (!outerSignal?.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = `${model} [key#${keyIdx + 1}] ${msg.slice(0, 140)}`;
      }
      return { ok: false, status: outerSignal?.aborted ? 499 : 504 };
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

    const models = this.modelsByTier[prompt.tier];
    if (models.length === 0) return null;

    const keyCount = this.apiKeys.length;
    const startKey = this.roundRobinKeyIdx % keyCount;
    this.roundRobinKeyIdx = (this.roundRobinKeyIdx + 1) % keyCount;

    for (const model of models) {
      for (let offset = 0; offset < keyCount; offset++) {
        if (signal?.aborted) return null;
        const keyIdx = (startKey + offset) % keyCount;
        if (this.isCooledDown(keyIdx, model, Date.now())) continue;

        try {
          await this.acquireRateLimitSlot(signal);
        } catch {
          return null;
        }

        const attempt = await this.callModelOnce(keyIdx, model, prompt, true, signal);
        if (attempt.ok) {
          return attempt.result;
        }
        if (attempt.status === 499 || signal?.aborted) {
          return null;
        }
        if (attempt.retryWithoutThinking) {
          const retry = await this.callModelOnce(keyIdx, model, prompt, false, signal);
          if (retry.ok) return retry.result;
          if (retry.status === 499 || signal?.aborted) return null;
        }
      }
    }

    return null;
  }
}
