# Variant & Modding Cookbook (`docs/VARIANTS.md`)

Use this guide when asked to modify rules, add house rules, or turn this codebase into another Catan variant (e.g., **Classic 4-Player 19-Hex**, **Friendly Robber**, **Harbormaster**, **Gold Hexes**, **Cities & Knights**, **Seafarers**).

---

## Recipe 1: Add a Lobby Rule or House-Rule Toggle

Example: *Friendly Robber (cannot rob players with ≤ 2 public VP)*, *Discard threshold = 9 instead of 7*, or *Custom VP target range*.

1. **Extend `LobbySettings`:**
   - `packages/shared/src/types.ts` — add the field to `LobbySettings` (with a sensible default).
   - `packages/shared/src/rules/stateFactory.ts` — initialize it in `createDefaultSettings()`.
   - `packages/shared/src/protocol.ts` — add the optional field to `ClientMessageSchema` (`lobbySettings.settings`).
2. **Allow lobby updates:**
   - `packages/server/src/room/lobbyHandlers.ts` — `applyLobbySettings()` merges `settingsPatch` into `state.settings`. Add validation or board-regeneration triggers there if needed.
3. **Apply the rule in `@catan/shared`:**
   - Update the relevant handler in `packages/shared/src/rules/handlers/` (e.g., `robberAndDiscard.ts`, `rollAndProduction.ts`, `buildingAndTurns.ts`) and any matching client-side helper in `packages/shared/src/rules/queries.ts`.
4. **Expose in the lobby UI:**
   - `packages/client/src/components/lobby/LobbyRulesPanel.tsx` — add the toggle/control and send `{ type: 'lobbySettings', settings: { ... } }` when `isHost`.
5. **Test:**
   - Add unit tests in `packages/shared/test/rules.test.ts` and run `npm test`.

---

## Recipe 2: Add a New `GameAction`, `GameEvent`, or `GamePhase`

Example: *Trade 2:1 with a special ability*, *undo setup*, or *a new resolution step*.

1. **Types & Zod protocol:**
   - `packages/shared/src/types.ts` — add to `GameAction`, `GameEvent`, and (if needed) `GamePhase` / `GameState`.
   - `packages/shared/src/protocol.ts` — add matching Zod entry in `GameActionSchema` (remember: server rejects any action not in `GameActionSchema`).
2. **Reducer & queries:**
   - `packages/shared/src/rules/reducer.ts` — route the new phase/action to a handler in `packages/shared/src/rules/handlers/`.
   - Remember to call `state.stateVersion++` on every valid state transition.
   - If you added a new `GamePhase`, check `getActivePlayerId()` in `packages/shared/src/rules/queries.ts` so turn ownership and client UI know who acts.
3. **Redaction & state patch:**
   - `packages/shared/src/rules/redact.ts` — if you added fields to `GameState`, mirror them into `ClientGameState`, `ClientStatePatch`, `redactPatch()`, `applyClientPatch()`, and `clientStateToRuleState()` (`queries.ts`).
   - If any part of the event or state is secret, strip it for non-owners in `redactEvent()` / `toPublicPlayer()`.
4. **Client effects & UI:**
   - `packages/client/src/store/eventFormat.ts` — add human-readable log formatting for the new `GameEvent`.
   - `packages/client/src/store/eventEffects.ts` — trigger any sounds, banners, or flying animations.
   - Wire the UI button/modal to `wsClient.sendAction(...)`.
5. **Bots & disconnect fallback:**
   - If the new phase/action can occur during a normal game, handle it in `packages/server/src/room/autoResolve.ts` and `tools/bots.ts` so `npm run bots` and turn-timeout recovery never stall.

---

## Recipe 3: Change Board Size / Build a Classic 4-Player 19-Hex or Seafarers Map

All board topology and tile counts are centralized in `packages/shared/src/board/`:

1. **Hex coordinates (`packages/shared/src/board/geometry.ts`):**
   - `getLandHexCoords()` currently returns 30 axial hexes (`3-4-5-6-5-4-3` for 5–6 players).
   - For a **classic 4-player 19-hex board** (`3-4-5-4-3`), filter `Math.abs(q) <= 2 && Math.abs(r) <= 2 && Math.abs(-q - r) <= 2`.
   - For **Seafarers / multi-island maps**, `getLandHexCoords()` (or a map-preset selector) can return arbitrary axial coordinates; `getBaseTopology()` automatically derives vertices, edges, neighbors, and coastal edges from whatever coords are returned.
   - Update harbor placement spacing in `geometry.ts` (`getHarborEdges()` / coastal ring steps) if `coastalEdges.length` changes.
2. **Bags & counts (`packages/shared/src/board/config.ts`):**
   - Update `TERRAIN_BAG` length to match `getLandHexCoords().length`.
   - Update `NUMBER_TOKENS` length to match non-desert land hexes.
   - Update `HARBOR_BAG` (e.g., 9 harbors = 4 generic + 5 specific for classic 4-player), `BANK_INITIAL_COUNT` (19 for 4-player, 24 for 5–6), and `DEV_DECK_COMPOSITION` (25 for 4-player, 34 for 5–6).
3. **Constraints & tests:**
   - Check `packages/shared/src/board/generator.ts` (`checkHardConstraints` and `evaluateBoardFairness`).
   - Update assertions in `packages/shared/test/board.test.ts` (which validates exact hex/edge/harbor counts across 10,000 seeds).

---

## Recipe 4: Add a New Terrain, Resource, Piece, or Dev Card

1. **Domain & config:**
   - `packages/shared/src/types.ts` — extend `Resource`, `Terrain`, `DevCardType`, or `PlayerPieces`.
   - `packages/shared/src/board/config.ts` — update `RESOURCES`, `TERRAIN_TO_RESOURCE`, `BUILDING_COSTS`, `PIECE_LIMITS`, `DEV_DECK_COMPOSITION`.
   - `packages/shared/src/protocol.ts` — update `ResourceSchema` / `ResourcePartialSchema` if resources changed.
2. **Rules & helpers:**
   - `packages/shared/src/rules/stateFactory.ts` (`emptyResourceCounts`, `fullBankCounts`), `queries.ts`, `redact.ts` (`applyClientPatch`), and relevant `handlers/*.ts`.
3. **Client labels & procedural fallbacks (zero external art needed):**
   - `packages/client/src/utils/resourceLabels.ts` and `packages/client/src/utils/devCards.ts`.
   - `packages/client/src/assets/fallbacks.ts` — add procedural SVG fallbacks for any new logical asset key (e.g. `hex_<terrain>`, `card_<resource>`, `dev_<type>`), and optionally extend `tools/build-assets.ts` (`npm run build:assets`).
   - Update board SVG layers (`HexesLayer.tsx`, `PiecesLayer.tsx`) and hand/trade panels (`HandAndBuildBar.tsx`, `BankPanel.tsx`, `TradePanel.tsx`).

---

## Recipe 5: Tune Timers, Auto-Collect, or Special Building Phase

- **Server timeouts (`packages/server/src/config.ts`):** `persistDebounceMs`, `skipDisconnectMs`, `autoDiscardMs`, `sbpAutoSkipMs`, `heartbeatCheckMs`, `heartbeatDropMs`.
- **Phase timer logic (`packages/server/src/room/timers.ts`):** Turn timer countdown, SBP timer, and 1.5s SBP auto-skip checks.
- **Disconnect & timeout automation (`packages/server/src/room/autoResolve.ts`):** Determines what happens when a disconnected player's turn is skipped or a turn timer expires.

---

## Known Quirks & Guardrails to Watch Out For

Read these before changing SBP, board balance, or adding state fields—they save debugging time:

1. **Hardcoded overrides in `packages/server/src/room.ts` and `lobbyHandlers.ts`:**
   - `room.ts` forces `sbpAllowMaritime = true`, `sbpAllowPlayDevCards = true`, and `balancedBoard = true` on snapshot restore (`room.ts` constructor), `startGame`, and `rematch` (`balancedBoard = true`).
   - `lobbyHandlers.ts` (`applyLobbySettings`) forces `sbpEnabled = false` whenever fewer than 4 players are in the lobby.
   - If your variant exposes those as user-controlled toggles (or enables SBP for 2–3 players), remove or update those overrides.
2. **State patch symmetry:**
   - `ClientStatePatch` (`redactPatch`) intentionally omits `board` and non-gameover `stats`. Any *new* dynamic `GameState` field that changes mid-game must be included in `ClientStatePatch` and merged in `applyClientPatch()`, or clients will silently keep stale values after `events` messages.
3. **`clientStateToRuleState()` (`packages/shared/src/rules/queries.ts`):**
   - Client components (like `useLegalPlacements.ts`) reconstruct a `GameState` from `ClientGameState` to run shared rule queries. If a shared query reads a new field, make sure `clientStateToRuleState()` passes it through cleanly.
4. **Always run `npm run bots` after rule or protocol changes:**
   - `tools/bots.ts` verifies full 6-player games end-to-end, checks `stateVersion` continuity, asserts zero hidden-info leaks (`assertNoHiddenInfoLeak`), and verifies localhost `p95 < 20 ms` latency.
