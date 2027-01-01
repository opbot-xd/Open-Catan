import type { GamePhase, LlmDecisionTier } from '@catan/shared';
import type { LlmProviderDiagnostics } from './types.js';

export type LlmLogStatus = 'ok' | 'fallback' | 'zero_choice' | 'macro_step' | 'aborted';

export interface LlmLogEntry {
  id: number;
  ts: number;
  turnNumber: number;
  phase: GamePhase;
  botId: string;
  botName: string;
  status: LlmLogStatus;
  tier?: LlmDecisionTier;
  modelUsed?: string;
  latencyMs?: number;
  chosenLabel?: string;
  endTurnAfter?: boolean;
  banter?: string;
  thoughts?: string;
  rawResponse?: string;
  systemPrompt?: string;
  userPrompt?: string;
  note?: string;
}

export interface LlmLogsSnapshot {
  generatedAt: number;
  stats: {
    totalEntries: number;
    llmCallsOk: number;
    fallbacks: number;
    zeroChoiceSkips: number;
    macroQueueHits: number;
    aborted: number;
    avgLatencyMs: number;
  };
  provider: LlmProviderDiagnostics | null;
  entries: LlmLogEntry[];
}

export class LlmLogStore {
  private readonly entries: LlmLogEntry[] = [];
  private nextId = 1;
  private llmCallsOk = 0;
  private fallbacks = 0;
  private zeroChoiceSkips = 0;
  private macroQueueHits = 0;
  private aborted = 0;
  private totalLatencyMs = 0;
  private latencySamples = 0;

  constructor(private readonly maxEntries = 120) {}

  record(entry: Omit<LlmLogEntry, 'id' | 'ts'>): void {
    const full: LlmLogEntry = {
      id: this.nextId++,
      ts: Date.now(),
      ...entry,
    };
    this.entries.push(full);
    while (this.entries.length > this.maxEntries) {
      // Prefer evicting noisy zero-choice skips first so real Gemini decisions & thoughts stay inspectable!
      const skipIdx = this.entries.findIndex((e) => e.status === 'zero_choice');
      if (skipIdx !== -1) {
        this.entries.splice(skipIdx, 1);
      } else {
        this.entries.shift();
      }
    }

    switch (entry.status) {
      case 'ok':
        this.llmCallsOk++;
        break;
      case 'fallback':
        this.fallbacks++;
        break;
      case 'zero_choice':
        this.zeroChoiceSkips++;
        break;
      case 'macro_step':
        this.macroQueueHits++;
        break;
      case 'aborted':
        this.aborted++;
        break;
    }

    if (typeof entry.latencyMs === 'number' && entry.latencyMs >= 0) {
      this.totalLatencyMs += entry.latencyMs;
      this.latencySamples++;
    }
  }

  clear(): void {
    this.entries.length = 0;
  }

  getSnapshot(providerDiagnostics: LlmProviderDiagnostics | null = null): LlmLogsSnapshot {
    return {
      generatedAt: Date.now(),
      stats: {
        totalEntries: this.entries.length,
        llmCallsOk: this.llmCallsOk,
        fallbacks: this.fallbacks,
        zeroChoiceSkips: this.zeroChoiceSkips,
        macroQueueHits: this.macroQueueHits,
        aborted: this.aborted,
        avgLatencyMs:
          this.latencySamples > 0 ? Math.round(this.totalLatencyMs / this.latencySamples) : 0,
      },
      provider: providerDiagnostics,
      entries: this.entries.slice().reverse(),
    };
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderLlmLogsHtml(snap: LlmLogsSnapshot): string {
  const p = snap.provider;
  const cooldownText =
    p && p.activeCooldowns.length > 0
      ? p.activeCooldowns
          .map((c) => `key#${c.keyIndex + 1}:${c.model} (${c.remainingSec}s)`)
          .join(', ')
      : 'None';

  const rows = snap.entries
    .map((e) => {
      const timeStr = new Date(e.ts).toISOString().slice(11, 23);
      const badgeColor =
        e.status === 'ok'
          ? '#16a34a'
          : e.status === 'zero_choice' || e.status === 'macro_step'
            ? '#0284c7'
            : e.status === 'fallback'
              ? '#dc2626'
              : '#ca8a04';

      const detailsBlocks: string[] = [];
      if (e.thoughts) {
        detailsBlocks.push(
          `<details open><summary>Gemini Thinking</summary><pre class="thought">${escapeHtml(e.thoughts)}</pre></details>`,
        );
      }
      if (e.rawResponse) {
        detailsBlocks.push(
          `<details><summary>Raw JSON Response</summary><pre>${escapeHtml(e.rawResponse)}</pre></details>`,
        );
      }
      if (e.userPrompt) {
        detailsBlocks.push(
          `<details><summary>Prompt Sent to Gemini (${e.userPrompt.length} chars)</summary><pre>${escapeHtml(e.userPrompt)}</pre></details>`,
        );
      }
      if (e.systemPrompt) {
        detailsBlocks.push(
          `<details><summary>System Prompt</summary><pre>${escapeHtml(e.systemPrompt)}</pre></details>`,
        );
      }

      return `<article class="card" data-status="${escapeHtml(e.status)}">
        <div class="meta">
          <span class="badge" style="background:${badgeColor}">${escapeHtml(e.status.toUpperCase())}</span>
          <strong>${escapeHtml(e.botName)}</strong>
          <span>T${e.turnNumber} · ${escapeHtml(e.phase)}</span>
          ${e.tier ? `<span class="pill">${escapeHtml(e.tier)}</span>` : ''}
          ${e.modelUsed ? `<span class="pill model">${escapeHtml(e.modelUsed)}</span>` : ''}
          ${typeof e.latencyMs === 'number' ? `<span class="muted">${e.latencyMs}ms</span>` : ''}
          <span class="muted" style="margin-left:auto">${timeStr}</span>
        </div>
        ${e.chosenLabel ? `<div class="choice"><strong>Move:</strong> ${escapeHtml(e.chosenLabel)}${e.endTurnAfter ? ' <em>(+ endTurn)</em>' : ''}</div>` : ''}
        ${e.banter ? `<div class="banter">“${escapeHtml(e.banter)}”</div>` : ''}
        ${e.note ? `<div class="note">${escapeHtml(e.note)}</div>` : ''}
        ${detailsBlocks.join('')}
      </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Catan Gemini Bot Logs (DEV)</title>
  <style>
    body { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #0f172a; color: #e2e8f0; padding: 16px; }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
    h1 { margin: 0; font-size: 18px; color: #f8fafc; }
    .actions a, .actions button { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 6px; padding: 6px 10px; text-decoration: none; cursor: pointer; font: inherit; font-size: 12px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 16px; }
    .stat { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 10px; }
    .stat .label { font-size: 11px; color: #94a3b8; }
    .stat .val { font-size: 18px; font-weight: 700; color: #f8fafc; margin-top: 2px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; }
    .badge { color: #fff; font-weight: 700; font-size: 10px; padding: 2px 6px; border-radius: 4px; }
    .pill { background: #334155; color: #cbd5e1; padding: 1px 6px; border-radius: 4px; font-size: 11px; }
    .pill.model { background: #4c1d95; color: #e9d5ff; }
    .muted { color: #94a3b8; }
    .choice { margin-top: 6px; font-size: 13px; color: #fde68a; }
    .banter { margin-top: 4px; font-size: 12px; font-style: italic; color: #c4b5fd; }
    .note { margin-top: 4px; font-size: 12px; color: #fca5a5; }
    details { margin-top: 8px; }
    summary { cursor: pointer; font-size: 12px; color: #93c5fd; }
    pre { white-space: pre-wrap; word-break: break-word; background: #020617; border: 1px solid #1e293b; padding: 8px; border-radius: 6px; font-size: 11.5px; max-height: 420px; overflow: auto; }
    pre.thought { border-left: 3px solid #a855f7; color: #e9d5ff; }
  </style>
</head>
<body>
  <header>
    <h1>Catan Gemini Bot Inspector (DEV /logs)</h1>
    <div class="actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <select id="statusFilter" onchange="applyFilter()" style="background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:5px 8px;font:inherit;font-size:12px">
        <option value="all">All Statuses</option>
        <option value="ok">LLM OK</option>
        <option value="fallback">Fallbacks</option>
        <option value="zero_choice">Zero-Choice Skips</option>
        <option value="macro_step">Macro Steps</option>
        <option value="aborted">Aborted</option>
      </select>
      <label style="font-size:12px;display:inline-flex;align-items:center;gap:4px;cursor:pointer">
        <input type="checkbox" id="autoRef" onchange="toggleAuto()" /> Auto 5s
      </label>
      <button onclick="location.reload()">Refresh</button>
      <a href="/logs?format=json">JSON</a>
    </div>
  </header>
  <section class="stats">
    <div class="stat"><div class="label">LLM Calls OK</div><div class="val">${snap.stats.llmCallsOk}</div></div>
    <div class="stat"><div class="label">Zero-Choice Skips</div><div class="val">${snap.stats.zeroChoiceSkips}</div></div>
    <div class="stat"><div class="label">Macro Steps Saved</div><div class="val">${snap.stats.macroQueueHits}</div></div>
    <div class="stat"><div class="label">Fallbacks / 429s</div><div class="val">${snap.stats.fallbacks} / ${p?.rateLimits429 ?? 0}</div></div>
    <div class="stat"><div class="label">Avg Latency</div><div class="val">${snap.stats.avgLatencyMs}ms</div></div>
    <div class="stat"><div class="label">Last 60s RPM</div><div class="val">${p ? `${p.recentRpmCount} / ${p.rpmLimit}` : 'n/a'}</div></div>
    <div class="stat"><div class="label">Active Cooldowns</div><div class="val" style="font-size:12px">${escapeHtml(cooldownText)}</div></div>
    ${p?.discoveredModels && p.discoveredModels.length > 0 ? `<div class="stat" style="grid-column:span 2"><div class="label">Discovered Active Models</div><div class="val" style="font-size:11.5px;color:#86efac">${escapeHtml(p.discoveredModels.join(', '))}</div></div>` : ''}
    ${p?.lastError ? `<div class="stat" style="grid-column:span 2"><div class="label">Last Provider Error</div><div class="val" style="font-size:11.5px;color:#fca5a5">${escapeHtml(p.lastError)}</div></div>` : ''}
  </section>
  <main>
    ${rows || '<p class="muted">No LLM bot decisions recorded yet. Start a game with a Gemini Bot!</p>'}
  </main>
  <script>
    function applyFilter() {
      var v = document.getElementById('statusFilter').value;
      document.querySelectorAll('article.card').forEach(function (el) {
        el.style.display = (v === 'all' || el.dataset.status === v) ? '' : 'none';
      });
    }
    var refTimer = null;
    function toggleAuto() {
      var on = document.getElementById('autoRef').checked;
      sessionStorage.setItem('catan_logs_auto', on ? '1' : '0');
      if (refTimer) clearInterval(refTimer);
      if (on) refTimer = setInterval(function () { location.reload(); }, 5000);
    }
    if (sessionStorage.getItem('catan_logs_auto') === '1') {
      document.getElementById('autoRef').checked = true;
      toggleAuto();
    }
  </script>
</body>
</html>`;
}
