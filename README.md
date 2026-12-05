# Settlers of Catan (Self-Hosted)

![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)
![WebSockets](https://img.shields.io/badge/Transport-WebSockets-010101)

Open-source, self-hosted, real-time browser implementation of **classic Settlers of Catan** on an expanded 30-hex board (up to 8 seats, 3+ to start by default). Deploy it on your own VPS or a managed host, share the URL + `ROOM_CODE` with friends, and play with zero accounts or external databases.

![In-game tabletop with 30-hex board, 3D dice tray, and trade dock](./docs/screenshots/tabletop.png)

| Room Gate (Passcode Entry) | Game Lobby & Seeded Board Preview |
|---|---|
| ![Room code gate screen](./docs/screenshots/gate.png) | ![Game lobby with player seats, rules, and live board preview](./docs/screenshots/lobby.png) |

## Features

- **Classic Server-Authoritative Rules:** Snake-draft setup, robber & `>7` discard, 34-card dev deck, Longest Road / Largest Army, player & maritime trades (`4:1`, `3:1`, `2:1`), 24-card bank piles with bank shortage rule, and optional Special Building Phase.
- **Expanded Board & Lobby:** 30 land hexes (`3-4-5-6-5-4-3`), 11 harbors, balanced seed generator with live preview, up to 8 seats, and 10 colors + colorblind shape overlays.
- **Manual Resource Claiming:** Glowing producing hexes & bank piles to click and collect (or skip before the next roll), plus an optional Auto-collect toggle.
- **Synced 3D Physics Dice:** Server-seeded `three.js` + `cannon-es` throw simulated identically on every client at 60 fps.
- **Ultra-Low Latency:** `ws` (`perMessageDeflate: false`, `TCP_NODELAY`), single-process in-memory reducer, compact `ClientStatePatch` deltas, and off-path debounced persistence — **< 20 ms** localhost p95 across 6 bots (`npm run bots`), and **~100 ms RTT** measured from Delhi to a Render Singapore server.
- **Reconnect-Proof:** `localStorage` `playerToken` auto-rejoin, manual seat reclaim, 60s disconnected-turn skip, and atomic `room.json` snapshots.
- **Coding-Agent Friendly & Variant-Ready:** Pure `@catan/shared` rules engine, Zod protocol, procedural SVG fallbacks, and agent docs in [AGENTS.md](./AGENTS.md) and [docs/](./docs/AGENTS.md) ([architecture](./docs/ARCHITECTURE.md), [variants cookbook](./docs/VARIANTS.md)) to easily mod rules or build variants.

## Deploy & Play

Lightweight single-instance container (~68 MiB RAM in gameplay) with persistent storage mounted at `/data`.

### VPS (Docker Compose + Caddy)

```bash
git clone <your-repo-url> catan && cd catan
cp .env.example .env   # set a strong ROOM_CODE, PUBLIC_URL, and DEBUG_MIN_PLAYERS=3
docker compose up -d --build
```

Put [Caddy](https://caddyserver.com/) in front for automatic HTTPS (`wss://`):

```caddyfile
catan.yourdomain.com {
    encode gzip
    reverse_proxy 127.0.0.1:8080
}
```

### Managed Hosting (Render, Oracle Cloud Free, Fly.io, Railway)

Deploy with **Runtime: Docker** using the included `Dockerfile`, set `ROOM_CODE`, `PUBLIC_URL`, and `DATA_DIR=/data`, point the health check to `/health`, and attach a persistent disk at `/data` if you want matches to survive restarts/idle sleep. See [DEPLOY.md](./DEPLOY.md) for the full EC2, Render, swap, firewall, and backup/restore guide.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ROOM_CODE` | `changeme` | Room passcode (**change in production**) |
| `PORT` | `8080` | HTTP + WebSocket port |
| `DATA_DIR` | `./data` (`/data` in Docker) | Snapshot directory for `room.json` |
| `PUBLIC_URL` | `http://localhost:8080` | Public `https://` origin reference |
| `DEBUG_MIN_PLAYERS` | `3` (`2` in `.env.example`) | Minimum players to start (`1` for solo testing) |

## Local Development & Verification

Requires **Node.js 20+** and **npm 10+**.

```bash
npm install
cp .env.example .env          # set DEBUG_MIN_PLAYERS=1 for solo multi-tab testing
npm run build:assets
npm run dev                   # server (:8080) + Vite client (:5173)
# Production single-process: npm run build && npm start
```

```bash
npm test && npm run lint && npm run build   # unit tests, type-check, build
npm run bots                                # 50 6-player WS games + leak & p95 < 20ms check
npx tsx tools/test-resilience.ts            # SIGKILL persistence & reconnect tests
```

## Project Layout

- `packages/shared/` — Pure TS rules reducer, axial board generator, Zod protocol, redaction, Vitest tests.
- `packages/server/` — Node `http` + `ws` server, `GameRoom`, pre-compressed static assets, atomic `room.json` persistence.
- `packages/client/` — React 18 + Vite + Zustand SPA, SVG board, seeded 3D dice, procedural fallbacks.
- `tools/` — Asset builder (`build-assets.ts`), 6-player WS bot suite (`bots.ts`), crash resilience (`test-resilience.ts`).
- `AGENTS.md` & `docs/` — Coding-agent onboarding ([AGENTS.md](./docs/AGENTS.md)), [ARCHITECTURE.md](./docs/ARCHITECTURE.md), and [VARIANTS.md](./docs/VARIANTS.md).
- `DEPLOY.md`, `DECISIONS.md`, `ASSETS.md` — Deployment, design decisions, and asset fallback notes.

> Unofficial open-source fan project, not affiliated with Catan GmbH or CATAN Studio. Procedural vector fallbacks work out of the box; any optional reference artwork in `assets-src/` is for private, non-commercial use only.
