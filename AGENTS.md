# AGENTS.md — Settlers of Catan (Self-Hosted)

Welcome! This codebase is a **single-room, server-authoritative, ultra-low-latency** Settlers of Catan web app built with a shared pure-TypeScript rules engine.

Read these next before making non-trivial edits:
- [docs/AGENTS.md](./docs/AGENTS.md) — design philosophy ("vibe"), full file map, non-negotiable invariants, and verification workflow.
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — end-to-end action lifecycle, phase state machine, board topology, client rendering/dice, and persistence.
- [docs/VARIANTS.md](./docs/VARIANTS.md) — step-by-step cookbook for adding house rules, new actions/phases, custom boards (e.g., 4-player 19-hex, Seafarers, Cities & Knights), and known quirks.

## Workspace Layout

- `packages/shared/` — Pure TS rules engine (`src/rules/`), axial board generator (`src/board/`), Zod protocol (`src/protocol.ts`), state/event redaction (`src/rules/redact.ts`), and Vitest tests (`test/`). **Zero Node/DOM imports.**
- `packages/server/` — Node 20 `http` + `ws` (`perMessageDeflate: false`, `TCP_NODELAY`), in-memory `GameRoom` (`src/room.ts`), debounced atomic JSON persistence (`src/persist.ts`), and pre-compressed static asset serving (`src/staticAssets.ts`).
- `packages/client/` — React 18 + Vite + Zustand (`src/store/`), layered SVG board (`src/components/board/`), seeded 3D dice (`src/components/dice/`), procedural SVG fallbacks (`src/assets/fallbacks.ts`), and WS client (`src/net/wsClient.ts`).
- `tools/` — Asset builder (`build-assets.ts`), 6-player WS bot stress/latency/leak harness (`bots.ts`), and SIGKILL crash-recovery suite (`test-resilience.ts`).

## Core Invariants (Keep These True)

1. **Server is authoritative; shared rules are pure:** Never mutate `prevState` in `applyAction`, never use `Math.random()` inside `packages/shared/src/rules/` (use `rngCtx` or `createRng(seed)`), and keep `packages/shared` runtime-agnostic.
2. **Strict `stateVersion` & compact patches:** Every broadcast mutation increments `state.stateVersion++` exactly once. Per-turn `ClientStatePatch` omits static `board` and `stats` (until `gameover`).
3. **Hidden info never leaves the server:** Opponent `resources`, `devCards`, `pendingClaims`, and `devDeck` must stay out of `PublicPlayerState`, `ClientStatePatch`, and unredacted `GameEvent`s.
4. **ESM `.js` extensions:** Relative TS imports across `packages/*` use `.js` suffixes (e.g. `import { ... } from './queries.js'`).

## Verification

```bash
npm test && npm run lint && npm run build
npm run bots                         # 50 6-player WS games + leak & p95 < 20ms latency check
npx tsx tools/test-resilience.ts     # SIGKILL persistence & reconnect tests
```
