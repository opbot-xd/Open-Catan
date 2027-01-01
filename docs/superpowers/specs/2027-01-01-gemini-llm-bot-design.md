# Gemini LLM Bot — Design Specification

## Goal

Add a second AI bot archetype (`botKind: 'llm'`) powered by Google Gemini reasoning models alongside the existing local heuristic bot (`botKind: 'smart'`), while respecting strict Google AI Studio free-tier quotas (RPM/RPD), zero hidden-information leaks, and zero game stalls.

## Core Design Principles

1. **Zero Hidden-Information Leakage:** All prompt inputs are constructed exclusively from `redactState(state, botId)` inside pure TypeScript (`packages/shared/src/bot/llmMenu.ts`). Opponent private hands, dev decks, and hidden VP cards never enter any prompt.
2. **Zero-Hallucination Enumerated Action Menu + 2-Step Macros:** Rather than asking Gemini to invent vertex/edge IDs or arbitrary JSON actions, the server enumerates legal choices as a compact numbered menu (with human-readable hex/pip/port summaries), including pre-validated 2-step `MaritimeTrade -> Build` macros and optional `endTurnAfter: true` flags so an entire turn executes in 1 API call.
3. **Zero-Choice Fast-Path:** Forced / trivial actions (`claimAll`, `order_roll`, `rollDice` without playable Knight, single robber victim, `endTurn`/`passSbp` when no meaningful action exists) execute immediately without calling Gemini (~70% reduction in API calls).
4. **3-Tier Reasoning Waterfall + Free-Tier Quota Pool:**
   - **Deep tier** (`setup`, `robber_move`, `robber_steal`, and `main` turns at `>= targetVP - 3`): defaults to `gemini-3-flash-preview` (`thinkingLevel: 'high'`) -> `gemini-2.5-flash` (`thinkingBudget: 2048`) -> `gemini-2.5-flash-lite` (`thinkingBudget: 1024`).
   - **Tactical tier** (standard `main` turns, `discard`, `road_building`): defaults to `gemini-3-flash-preview` (`thinkingLevel: 'low'`) -> `gemini-2.5-flash` (`thinkingBudget: 512`) -> `gemini-2.5-flash-lite` (`thinkingBudget: 512`).
   - **Quick tier** (incoming trade accept/decline, `sbp`): defaults to `gemini-2.5-flash-lite` (`thinkingBudget: 256`) -> `gemini-2.5-flash` (`thinkingBudget: 256`).
   - Auto-selects `thinkingLevel` for Gemini 3+/4+ model IDs and `thinkingBudget` for Gemini 2.5 model IDs.
   - All model chains, keys (`GEMINI_API_KEYS` / `GEMINI_API_KEY`), RPM cap (`GEMINI_RPM_LIMIT`), min gap (`GEMINI_MIN_GAP_MS`), max bots (`GEMINI_MAX_BOTS`), and timeouts are configurable via `.env`.
5. **Quota Safety & Zero Stalls:**
   - Global sliding-window RPM limiter + min inter-request gap prevents bursts even with multiple LLM bots.
   - Multi-key rotation on `429`; per-`(key, model)` cooldown on `429`/`404`/`403` so exhausted or unavailable models are skipped cleanly without wasting retries.
   - Hard fallback: if all keys/models fail, time out, or return malformed output, the bot seamlessly executes that single move via `chooseSmartBotAction` so the game never stalls.
6. **Async Version Safety:** Every in-flight Gemini call is bound to `(state.stateVersion, AbortController)`. Any state mutation while waiting aborts/discards the stale LLM result and reschedules cleanly.

## Architecture & Module Map

- **`packages/shared`** (pure TS, zero Node/DOM imports):
  - `src/types.ts`: `BotKind = 'smart' | 'llm'`; optional `botKind?: BotKind` on `PlayerState` and `PublicPlayerState`.
  - `src/protocol.ts`: `addBot` accepts optional `botKind`; `welcome` carries `llmBotsAvailable` and `maxLlmBots`; new ephemeral `ServerMessage` variants `{ type: 'botStatus', botId, thinking, banter? }`.
  - `src/rules/stateFactory.ts` & `src/rules/redact.ts`: preserve and project `botKind`.
  - `src/bot/llmMenu.ts`: `getZeroChoiceBotAction`, `buildLlmDecisionPrompt`, `classifyDecisionTier`, compact board/hand/opponent serializer, numbered legal menu + 2-step `Trade -> Build` macros + player trade candidates.
- **`packages/server`**:
  - `src/config.ts`: `geminiApiKeys`, `geminiModelsDeep`, `geminiModelsTactical`, `geminiModelsQuick`, `geminiRpmLimit`, `geminiMinGapMs`, `geminiMaxBots`, `geminiTimeoutMs`, `geminiDeepTimeoutMs`.
  - `src/llm/types.ts`: `LlmDecisionProvider` interface (provider-agnostic for future adapters).
  - `src/llm/geminiClient.ts`: native `fetch()` Gemini REST client with structured JSON `responseSchema`, auto `thinkingLevel`/`thinkingBudget`, multi-key rotation, per-`(key, model)` cooldowns, and global RPM rate-limiter.
  - `src/room/botController.ts`: supports both synchronous `'smart'` bots and asynchronous `'llm'` bots, per-bot `pendingQueue` for macro/endTurn batching, `AbortController` + `stateVersion` staleness guard, `botStatus` thinking/banter broadcast, and throttled safe banter sanitizer.
  - `src/room/lobbyHandlers.ts` & `src/room.ts`: enforces `geminiApiKeys.length > 0` and `geminiMaxBots` cap on `addBot` with `botKind: 'llm'`, sends `llmBotsAvailable` / `maxLlmBots` in `welcome`, and wires `onBotStatus` callbacks.
- **`packages/client`**:
  - `src/store/types.ts`, `src/store/gameStore.ts`, `src/net/wsClient.ts`: tracks `llmBotsAvailable`, `maxLlmBots`, `botThinkingById`, and `botBanterById` (auto-clearing after ~7s).
  - `src/components/lobby/LobbyPlayersPanel.tsx`: `+ Add Gemini Bot` button (disabled with tooltip when unconfigured or at cap), distinct `GEMINI` badge & sparkle icon.
  - `src/components/table/PlayersHud.tsx`: `GEMINI` badge, subtle animated `Thinking…` pill while active, and compact 1-line public banter quote when emitted.

## Verification Plan

- Shared unit tests (`packages/shared/test/llmMenu.test.ts`): zero-choice fast-paths, legal menu generation for every phase (setup, robber, discard, road building, incoming trade, main + 2-step macros, SBP), and strict hidden-info leak assertions.
- Server integration tests (`packages/server/test/llmBots.test.ts`): mocked Gemini REST provider verifying 3-tier model selection, `thinkingLevel` vs `thinkingBudget` formatting, macro queue execution (1 LLM call -> multiple actions), 429 key/model failover, stale `stateVersion` abort/drop, lobby cap enforcement, and fallback to smart bot on total outage.
- Full repo check: `npm test && npm run lint && npm run build`.
