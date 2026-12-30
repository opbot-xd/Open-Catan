# Architecture Reference (`docs/ARCHITECTURE.md`)

High-signal reference for how actions, state synchronization, board geometry, client rendering, and persistence fit together.

---

## 1. End-to-End Action Lifecycle

```text
Client UI click
  └─▶ wsClient.sendAction(action)              [packages/client/src/net/wsClient.ts]
        └─ JSON over WS (perMessageDeflate: false, TCP_NODELAY)
        ▼
  GameRoom.attachSocket -> handleMessage       [packages/server/src/room.ts]
        ├─ Zod validation: ClientMessageSchema [packages/shared/src/protocol.ts]
        └─ handleGameAction()
             └─ applyAction(state, playerId, action, makeCryptoRng())
                  │                            [packages/shared/src/rules/reducer.ts]
                  ├─ invalid -> send { type: 'actionRejected', clientSeq, reason }
                  └─ valid   -> state = res.state (stateVersion++)
                       ├─ syncPhaseTimers()    [packages/server/src/room/timers.ts]
                       ├─ broadcastAll:
                       │    redactEvent(ev, viewerId)
                       │    redactPatch(state, viewerId)   [packages/shared/src/rules/redact.ts]
                       └─ schedulePersist()    [packages/server/src/persist.ts]
        ▼
  wsClient.handleServerMessage                 [packages/client/src/net/wsClient.ts]
        ├─ gap check: msg.stateVersion > curVersion + 1 -> send requestSnapshot
        └─ useGameStore.applyEvents()          [packages/client/src/store/gameStore.ts]
             ├─ applyClientPatch(prev, patch)  (merges onto cached board)
             └─ processGameEvents()            [packages/client/src/store/eventEffects.ts]
                  └─ toast/feed logs, flying cards, 3D dice trigger, audio hooks
```

### Message Types (`packages/shared/src/protocol.ts`)
- **Client → Server:** `hello` (set `spectate: true` to join read-only), `claimSeat`, `requestSnapshot`, `setName`, `setColor` (host may also recolor bots via `seatId`), `ready`, `addBot`, `removeBot`, `lobbySettings`, `rerollBoard`, `startGame`, `rematch`, `resetToLobby`, `kickSeat`, `setAutoCollect`, `skipTurn`, `action` (`GameAction`), `chat`, `emoji`, `ping`.
- **Server → Client:**
  - `welcome`: Sent on bind; includes `role` (`player` | `spectator`), `playerId`/`playerToken` (`null` for spectators), full redacted `state`, `chatHistory`, and current `spectatorCount`.
  - `snapshot`: Full `redactState` + deadlines (sent on game start, lobby settings/board changes, rematch, reset, or `requestSnapshot`).
  - `events`: Incremental `events[]` + `ClientStatePatch` (no `board`, no `stats` unless `gameover`) + `turnDeadline` / `sbpDeadline` + optional `clientSeqAck`.
  - `presence`: Lightweight `{ players, stateVersion, spectatorCount }` update for connect/disconnect/name/color/ready changes.
  - `actionRejected`, `authError`, `chat`, `emoji`, `pong`.

---

## 2. Game Phase State Machine

All 11 phases live in `GamePhase` (`packages/shared/src/types.ts`):

1. `lobby` — Players join, pick colors, ready up; host configures `LobbySettings` and board seed.
2. `order_roll` — Contenders roll 2d6 (`orderRoll`); ties trigger a tie-breaker round; highest winner sets clockwise `turnOrder`.
3. `setup` — Snake draft (`round: 1 | 2`, `step: 'settlement' | 'road'`). Round 2 settlements grant starting adjacent resources.
4. `roll` — Start of active player's turn. Active player may `rollDice` or `playKnight` first (which sets `returnPhase = 'roll'`).
5. `discard` — Entered on rolling `7` if any player has `> 7` cards (`discardRequired` map). Any listed player can submit `discardCards` out of turn order; once empty, transitions to `robber_move`.
6. `robber_move` — Active player must `moveRobber` to a different hex. Populates `robberCandidates` (adjacent opponents with `>= 1` card).
7. `robber_steal` — Entered if `robberCandidates.length > 0`; active player calls `stealCard`, then returns to `returnPhase` (`'main'`, `'roll'`, or `'sbp'`).
8. `main` — Active player builds, buys dev cards, plays dev cards (max 1 non-VP card/turn, not bought this turn), trades with bank/harbors or players, or calls `endTurn`.
9. `road_building` — Entered on `playRoadBuilding` (places up to 2 free roads via `placeFreeRoad`, or fewer if at road limit / no legal edges), then returns to `returnPhase`.
10. `sbp` — **Special Building Phase** (when `sbpEnabled === true`). Cycles clockwise through `sbpQueue` after `endTurn`. Players build/buy (plus dev cards/maritime if enabled) and `passSbp` (auto-skipped in 1.5s if unable to act and no pending claims).
11. `gameover` — Triggered by `checkWinnerOnOwnTurn()` (`computeTotalVP >= settings.targetVP`) on a player's own turn (including start of turn if they reached target VP during SBP or via Longest Road).

### Out-of-Turn Exceptions in `applyAction` (`packages/shared/src/rules/reducer.ts`)
Before checking `getActivePlayerId(state) === playerId`, `applyAction` allows:
- `claimResource` and `claimAll` — Anytime before the next `rollDice` (even out of turn or during `sbp`), provided the game is not in `lobby` or `gameover`.
- `acceptTrade`, `declineTrade`, `markTradeInterested`, `cancelTrade` — Handled in `claimsAndTrades.ts` outside strict turn-lock (during `main`).
- `discardCards` — Any player listed in `state.discardRequired`.

---

## 3. Board Topology & Generator

- **Geometry (`packages/shared/src/board/geometry.ts`):**
  - `getLandHexCoords()` generates pointy-top axial coordinates `(q, r)` with `q ∈ [-3, 2]`, `r ∈ [-3, 3]`, `s = -q - r ∈ [-2, 3]` → 30 land hexes in row counts `3-4-5-6-5-4-3`.
  - Vertex and edge IDs are quantized from pixel coordinates (`HEX_SIZE = 60`), yielding precomputed adjacency tables (`hexToVertices`, `hexToNeighbors`, `vertexToHexes`, `vertexToEdges`, `vertexToVertices`, `edgeToVertices`, `edgeToHexes`, `coastalEdges`).
  - 11 harbors are spaced along the clockwise `coastalEdges` ring so no two harbors share a vertex.
- **Configuration (`packages/shared/src/board/config.ts`):**
  - `TERRAIN_BAG` (30 hexes), `NUMBER_TOKENS` (28 tokens, 2 deserts), `HARBOR_BAG` (6 generic + 5 resource `2:1`), `BANK_INITIAL_COUNT` (24), `DEV_DECK_COMPOSITION` (34 cards), `PIECE_LIMITS` (5 settlements, 4 cities, 15 roads), `BUILDING_COSTS`.
- **Generator (`packages/shared/src/board/generator.ts`):**
  - Hard constraints: no adjacent `6`/`8` ("red") tokens, no adjacent deserts.
  - Balanced mode (`balanced: true`): runs up to `maxIterations` (default 80) scoring vertex pip spread, resource pip fairness, same-number adjacency, terrain clustering, and `2`/`12` clumping, picking the lowest-penalty layout.

---

## 4. Client Rendering, Legal Placements & 3D Dice

- **Layered SVG Board (`packages/client/src/components/board/CatanBoard.tsx`):**
  - Pan/zoom viewport (`useBoardViewport.ts`), coast & SVG defs (`BoardDefsAndCoast.tsx`), terrain/tokens/robber/claim badges (`HexesLayer.tsx`), harbors (`HarborsLayer.tsx`), roads/settlements/cities (`PiecesLayer.tsx`), and interactive build ghosts (`PlacementGhostsLayer.tsx`).
- **Zero-round-trip placement ghosts (`useLegalPlacements.ts`):**
  - Converts redacted `ClientGameState` via `clientStateToRuleState()` and calls `@catan/shared` queries (`getLegalSettlementVertices`, `getLegalRoadEdges`, `getLegalCityVertices`) inside `useMemo`.
- **Deterministic 3D Dice (`packages/client/src/components/dice/`):**
  - Server sends `{ rollId, seed, d1, d2 }`.
  - `simulateSeededThrow(seed)` (`dicePhysics.ts`) steps `cannon-es` synchronously for 96 frames, inspects final cube orientations in `DiceTray3D.tsx`, assigns textures with opposite faces summing to 7 so the settled top faces display `d1` and `d2`, and replays the recorded frames at 60 fps.
- **Assets & Fallbacks (`packages/client/src/assets/`):**
  - `assetManager.ts` loads `/assets/manifest.json` and preloads images upfront. If any key is missing, `getFallbackAssetUri()` (`fallbacks.ts`) returns a clean procedural SVG data URI.

---

## 5. Persistence, Timers & Reconnects

- **Atomic Snapshots (`packages/server/src/persist.ts`):** `RoomPersistence` debounces saves (`120 ms` default) and writes `room.json.tmp` → `fs.rename` → `room.json` inside `DATA_DIR`. `createCatanServer` flushes pending writes on `SIGINT`/`SIGTERM`.
- **Seat Recovery (`packages/server/src/room.ts`):**
  - Returning clients send `playerToken` (from `localStorage`) in `hello` to rebind directly.
  - Players who lost their token can reclaim a disconnected seat via `claimSeat` (matching seat name, rotating the token).
  - **Spectators** send `hello` with `spectate: true`. They take no seat/token, never count against `MAX_PLAYERS`, receive the same per-viewer redacted broadcasts with a `null` viewer id (`self: null`), and every game/lobby mutation they send is ignored server-side. `presence` tracks live watcher counts, and the client shows a read-only spectator HUD instead of the hand/action dock.
- **Timers & Auto-Resolve (`packages/server/src/room/timers.ts`, `autoResolve.ts`):**
  - Disconnected players auto-claim pending resources immediately and auto-discard after `20 s` (`autoDiscardMs`).
  - After `60 s` offline (`skipDisconnectMs`), other players can trigger `skipTurn` (`autoResolveTurn`).
  - Active turn timers (`turnTimerSec`) and SBP timers (`sbpDurationSec` + `1.5 s` `sbpAutoSkipMs`) run in `RoomTimers`.
