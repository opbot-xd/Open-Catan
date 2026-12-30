# Coding Agent Guide (`docs/AGENTS.md`)

This guide captures the project's **design philosophy, file layout, invariants, and verification loop** so any coding agent can understand the codebase quickly and ship clean changes or Catan variants without breaking guarantees.

---

## 1. Design Philosophy ("The Vibe")

- **Single-room & friend-group focused:** One `GameRoom` in memory, gated by `ROOM_CODE`. No accounts, no database, no microservices, no horizontal scaling complexity.
- **Zero perceived latency:** `ws` runs with `perMessageDeflate: false` and `socket.setNoDelay(true)`. Turns execute synchronously in memory, broadcast compact `ClientStatePatch` deltas, and persist to disk *after* broadcasting (debounced atomic write).
- **Server-authoritative, client-assisted:** The server validates every `GameAction` through `applyAction()` in `@catan/shared`. The client imports `@catan/shared` too, purely to compute local legal-placement highlights and merge patches—never to trust client state.
- **Zero hidden-info leaks:** Hands, dev cards, pending claims, and the dev deck are redacted per recipient (`redactPatch`, `redactState`, `redactEvent`) before hitting the wire.
- **Self-contained visuals:** The SVG tabletop, 3D `three.js` + `cannon-es` dice, WebAudio/Howler sounds, and procedural SVG fallbacks (`packages/client/src/assets/fallbacks.ts`) work out of the box even with no external art files.

---

## 2. Repository Map

### `packages/shared/src/` (Pure TypeScript, shared by server + client + tools)
- `types.ts` — Core domain types: `Resource`, `Terrain`, `BoardData`, `LobbySettings`, `GamePhase`, `GameState`, `ClientGameState`, `GameAction`, `GameEvent`, `ActionRngContext`.
- `protocol.ts` — Zod `GameActionSchema` and `ClientMessageSchema` + `ServerMessage` union.
- `rng.ts` — Deterministic seeded PRNG (`createRng`, `randInt`, `shuffle`).
- `board/config.ts` — Single source of truth for bags/limits/costs (`TERRAIN_BAG`, `NUMBER_TOKENS`, `HARBOR_BAG`, `BANK_INITIAL_COUNT`, `DEV_DECK_COMPOSITION`, `PIECE_LIMITS`, `BUILDING_COSTS`, `MAX_PLAYERS`, `PLAYER_COLORS`).
- `board/geometry.ts` — Pointy-top axial coordinate layout (`getLandHexCoords`) and topology maps (`hexToVertices`, `vertexToEdges`, `coastalEdges`, etc.).
- `board/generator.ts` — Hard constraints + fairness-scored board generator (`generateBoard`).
- `rules/reducer.ts` — Pure `applyAction(prevState, playerId, action, rngCtx)` entrypoint.
- `rules/handlers/*.ts` — Modular phase/action handlers:
  - `orderAndSetup.ts` — Order roll tie-breaking & snake-draft setup.
  - `rollAndProduction.ts` — Dice roll, claim expiry, bank-shortage production, 7-roll discard/robber branch.
  - `robberAndDiscard.ts` — `>7` hand discard, robber move, random card steal.
  - `buildingAndTurns.ts` — Roads, settlements, cities, dev card purchase, `endTurn`, `passSbp`, free road-building roads.
  - `claimsAndTrades.ts` — Manual `claimResource`/`claimAll`, maritime trade, player trade offers.
  - `devCards.ts` — Knight, Road Building, Year of Plenty, Monopoly.
- `rules/queries.ts` — `getActivePlayerId`, `clientStateToRuleState`, legal placement queries, maritime rates, VP calculations, `canAffordAnySbpAction`.
- `rules/helpers.ts` — `payResources`, `checkWinnerOnOwnTurn`, `syncLongestRoad`, `syncLargestArmy`, `claimPlayerResource`.
- `rules/longestRoad.ts` — DFS longest-road calculation respecting opponent settlements/cities.
- `rules/stateFactory.ts` — `createDefaultSettings`, `createLobbyState`, `createPlayerState`, `startGameState`.
- `rules/redact.ts` — `ClientStatePatch`, `redactPatch`, `redactState`, `applyClientPatch`, `redactEvent`.
- `bot/` — Pure, zero-cheat Grandmaster Catan AI (`tracker.ts`, `scoring.ts`, `trading.ts`, `planner.ts`, `search.ts`, `index.ts`) with exact/Bayesian opponent card counting, strict 7+ VP trade embargo & clever negotiation, snake-draft setup lookahead, exhaustive discard optimization, and multi-step beam search operating strictly on redacted `ClientGameState`.
- `packages/shared/test/` — `board.test.ts` (10,000-seed board checks), `rules.test.ts` (full rules suite), and `bot.test.ts` (AI strategy & full-game tests).

### `packages/server/src/` (Node 20 `http` + `ws`)
- `index.ts` — HTTP server (`/health` + static assets), `WebSocketServer` (`perMessageDeflate: false`, `setNoDelay(true)`), heartbeat sweep, graceful shutdown flush.
- `config.ts` — `loadConfig()` env vars & timer defaults (`persistDebounceMs`, `skipDisconnectMs`, `autoDiscardMs`, `sbpAutoSkipMs`, `heartbeatCheckMs`, `heartbeatDropMs`).
- `room.ts` — `GameRoom`: socket lifecycle, message routing, action execution, redacted broadcasts, disconnect handling, SBP/turn timer callbacks.
- `room/lobbyHandlers.ts` — Seat creation, bot seats (`addBot`/`removeBot`), lobby settings updates, board reroll, reset to lobby, kick seat.
- `room/botController.ts` — Server-side paced driver executing `@catan/shared` smart bot actions with trade-wait and anti-stall fallbacks.
- `room/timers.ts` — `RoomTimers` managing turn timer, SBP timer, 1.5s SBP auto-skip, and disconnect auto-discard timers.
- `room/autoResolve.ts` — Timeout/disconnect fallbacks (`autoDiscardPlayer`, `autoResolveTurn`).
- `room/rng.ts` — Server `crypto.randomInt` `ActionRngContext` adapter (`makeCryptoRng`).
- `persist.ts` — `RoomPersistence`: debounced atomic write (`room.json.tmp` → `rename` → `room.json`).
- `staticAssets.ts` — In-memory cached static file server with pre-computed Brotli/Gzip and immutable caching on `/assets/*`.

### `packages/client/src/` (React 18 + Vite + Zustand)
- `net/wsClient.ts` — Singleton WS client, reconnect backoff, 3s RTT `ping`/`pong`, gap detection (`requestSnapshot`), `sendAction`.
- `store/gameStore.ts`, `store/eventEffects.ts`, `store/eventFormat.ts`, `store/types.ts` — Zustand state, patch application, event-driven sounds/animations/logs.
- `components/board/` — `CatanBoard.tsx`, `HexesLayer.tsx`, `HarborsLayer.tsx`, `PiecesLayer.tsx`, `PlacementGhostsLayer.tsx`, `useLegalPlacements.ts`, `BoardDefsAndCoast.tsx`, `BoardControls.tsx`, `useBoardViewport.ts`.
- `components/dice/` — `DiceTray3D.tsx`, `dicePhysics.ts`, `diceMaterials.ts`, `diceSoundBus.ts`.
- `components/lobby/` — `LobbyHeader.tsx`, `LobbyRulesPanel.tsx`, `LobbyBoardPreview.tsx`, `LobbyPlayersPanel.tsx`, `LobbyDevDeckPanel.tsx`, `LobbyActionFooter.tsx`.
- `components/dock/`, `components/hand/`, `components/modals/`, `components/table/` — Trading UI, resource hand/build bar, robber/discard/dev modals, HUD & phase banners.
- `assets/assetManager.ts` & `assets/fallbacks.ts` — Manifest loader + procedural SVG data-URI fallbacks.

### `tools/`
- `build-assets.ts` — Generates hashed `.webp`/`.svg` assets + `packages/client/public/assets/manifest.json`.
- `bots.ts` — Plays 50 complete 6-player games over real WebSockets, asserts zero state desyncs, zero hidden-info leaks, and localhost `p95 < 20 ms` broadcast latency.
- `test-resilience.ts` — Tests `SIGKILL` persistence recovery and mid-game disconnects/rejoins.

---

## 3. Non-Negotiable Invariants

1. **Keep `packages/shared` pure:** Zero `node:*` imports, zero DOM/React imports. Everything in `packages/shared` runs in Node, browser, and Vitest.
2. **Never mutate `prevState`:** `applyAction` clones with `structuredClone(prevState)` at entry. Handlers mutate the cloned `state` only.
3. **Deterministic/injectable RNG in rules:** Never call `Math.random()` inside `packages/shared/src/rules/`. Use `rngCtx` (`ActionRngContext`) in handlers and `createRng(seed)` from `packages/shared/src/rng.ts` so unit tests stay deterministic.
4. **Exact `stateVersion` continuity:** Every server broadcast (`events` or `presence`) must bump `state.stateVersion++` exactly once. Clients (`wsClient.ts`) and `tools/bots.ts` rely on sequential `stateVersion` numbers to detect missed messages.
5. **Strict redaction:** Never expose `state.devDeck`, another player's `resources`, `devCards`, or `pendingClaims`, or secret event payloads (`cardStolen.resource`, `devCardBought.card`, `cardsDiscarded.resources`) to unauthorized viewers. `npm run bots` enforces this via `assertNoHiddenInfoLeak`.
6. **Keep `ClientStatePatch` lean:** Do not include `board` in `ClientStatePatch` (`redactPatch`). Static board topology is sent only in `welcome` and `snapshot`.
7. **Keep persistence off the hot path:** Always broadcast first, then call `this.schedulePersist()` (`RoomPersistence` debounces and writes asynchronously).
8. **Preserve ESM `.js` import extensions:** TypeScript files across `packages/*` use explicit `.js` extensions on relative imports (e.g., `from './helpers.js'`).

---

## 4. Verification Workflow

Run these after your edits (all four packages/tools work locally without Docker):

```bash
# 1. Rules + 10,000-seed board unit tests
npm test

# 2. Type-check all 3 workspace packages
npm run lint

# 3. Build shared -> client -> server
npm run build

# 4. 50 full 6-player games over WS (verifies rules, desyncs, hidden-info leaks, p95 < 20ms)
npm run bots

# 5. Crash recovery & reconnect resilience
npx tsx tools/test-resilience.ts
```

> **Tip:** If you add a new `GamePhase` or mandatory player prompt, update both `packages/server/src/room/autoResolve.ts` and `tools/bots.ts` so `npm run bots` and disconnect timeouts can complete full games without hanging.
