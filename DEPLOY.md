# Private Catan — Deployment Guide

## 1. What this is

A private, real-time, browser-based **Catan (5–6 player)** for one friend group:

- One room, gated by a `ROOM_CODE`. Lobby with seats, colors, ready-up, host settings, and a live board preview with reroll and seed.
- Server-authoritative rules: setup snake draft, production, robber/discard, dev cards (1 per turn, VP cards count automatically), Longest Road / Largest Army, optional Special Building Phase, player trades, and bank/port trades at `4:1`, `3:1` or `2:1`.
- Interactive SVG board with zoom and pan. You collect resources by clicking the glowing hex (or turn on auto-collect). 3D physics dice. A top-left Players panel shows public VP, dev card counts, LR/LA holders and the turn timer. A banner shows what each player collected this roll.
- Voice chat: a WebRTC mesh (peer-to-peer) with mute, push-to-talk, deafen, device picker and a roster.
- Persistence: the game state is saved to `/data/room.json`, so it survives restarts and crashes. Players can reconnect or reclaim their seat.

## 2. Tech stack and architecture

| Layer | Tech |
|---|---|
| `packages/shared` | TypeScript. Pure rules reducer, board generator, Zod protocol, state redaction. Vitest tests. |
| `packages/server` | Node 20, Express (static files + `/health`), `ws` WebSocket, voice signaling relay, debounced atomic JSON persistence |
| `packages/client` | React 18, Vite, Zustand, SVG board, three.js + cannon-es dice, Howler audio, WebRTC voice |
| Infra | Multi-stage Docker image (`node:20-alpine`, non-root), Docker Compose, named volume `catan_data` |

```mermaid
flowchart LR
  B1["Browser A (React, SVG, three.js)"] -- "HTTPS / WSS" --> P["Reverse proxy (Caddy, TLS)"]
  B2["Browser B..F"] -- "HTTPS / WSS" --> P
  P -- "HTTP + WS :8080" --> S["Node server (Express + ws)"]
  S --> R["Rules reducer (shared)"]
  S --> D[("/data/room.json")]
  B1 <-. "WebRTC audio (P2P, STUN/TURN)" .-> B2
```

How the pieces fit together:

- The server is the single source of truth. Clients send actions, and the server validates them with the shared reducer.
- The server then broadcasts redacted events and patches, so nobody sees another player's hand.
- Voice audio never passes through the server. The server only relays signaling messages.

## 3. Hardware needs

These numbers were measured on the running container during a 3-player game: about **68 MiB RAM** and a few percent CPU. Because voice is peer-to-peer, the server load stays tiny even with 6 players.

| Profile | vCPU | RAM | Disk | Notes |
|---|---|---|---|---|
| Minimum (free tier) | 1 | 1 GB **+ 2 GB swap** | 8 GB | The build (`tsc` + `vite`) peaks at about 700–900 MB of RAM, so swap is needed on 1 GB machines |
| Recommended | 2 | 2 GB | 10–20 GB | e.g. EC2 `t4g.small` / `t3.small`. Builds without swap |
| Plus self-hosted TURN | 2 | 2 GB | 20 GB | Relaying voice for 6 people uses about 50–100 KB/s per relayed stream |

Bandwidth for the game itself is negligible (KB/s).

## 4. Read this before deploying

1. **HTTPS is mandatory.** Browsers only allow microphone access (`getUserMedia`) on `https://` or `localhost`. The WebSocket automatically switches to `wss://` when the page is served over HTTPS.
2. **Run a single instance.** Room state lives in memory plus `/data`. Do not scale horizontally.
3. **Persistent disk.** Mount `/data`, or games are lost when the container restarts.
4. **Use a TURN server for reliable voice.** STUN alone fails on many mobile/4G and strict-NAT networks. Options:
   - A hosted TURN provider (Metered, Cloudflare Calls TURN, Twilio) — easiest.
   - Self-host `coturn` on the same VM (open UDP 3478 plus a relay port range).
5. **Pick a strong `ROOM_CODE`.** It is the only access control.

### Environment variables

| Var | Default | Purpose |
|---|---|---|
| `ROOM_CODE` | `changeme` | Code players must enter. **Change it.** |
| `PORT` | `8080` | Port the server listens on |
| `DATA_DIR` | `/data` (in Docker) | Where `room.json` is stored |
| `PUBLIC_URL` | `http://localhost:8080` | Your public `https://` URL |
| `STUN_URLS` | Google STUN | Comma-separated list |
| `TURN_URLS` | — | e.g. `turn:turn.example.com:3478,turns:turn.example.com:5349` |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | — | TURN auth |
| `DEBUG_MIN_PLAYERS` | `3` | Minimum players to start (set `1` to test alone) |

## 5. Option A — Free or managed platforms

| Platform | WebSockets | Free tier | Persistent disk | Sleeps when idle | Verdict |
|---|---|---|---|---|---|
| **Render** | ✅ | ✅ | ❌ on free (paid disk from about $7/mo) | Yes, after ~15 min | Easiest. Fine for casual sessions, but the game resets on sleep or redeploy |
| **Oracle Cloud Always Free** | ✅ | ✅ (Arm VM, up to 4 OCPU / 24 GB) | ✅ | No | **Best free option.** Treat it like EC2 (section 6) |
| Fly.io | ✅ | Trial or small paid | ✅ volumes | Optional | Good, but costs a few dollars a month |
| Koyeb / Railway | ✅ | Limited | Limited / paid | Varies | OK alternatives |

### Render quick deploy (Docker)

1. Push the repo to GitHub.
2. In Render, choose **New → Web Service**, connect the repo, and set **Runtime: Docker** (it uses the existing `Dockerfile`).
3. Set the instance type to Free (or Starter so it doesn't sleep).
4. Add these environment variables:
   - `ROOM_CODE`
   - `PUBLIC_URL=https://<app>.onrender.com`
   - `DATA_DIR=/data`
   - TURN vars (recommended)
5. Set **Health Check Path** to `/health`.
6. Optional (paid plan): add a **Disk** mounted at `/data` so games survive restarts.
7. Open `https://<app>.onrender.com`. HTTPS and WSS work automatically.

> On the free plan, the first visit after it sleeps takes about 30–60 s to wake up. Open the site a minute before game night.

## 6. Option B — AWS EC2 (recommended for real use)

**1. Launch the instance**
- OS: Ubuntu 24.04 LTS.
- Size: `t4g.small` (Arm, 2 GB) recommended, or `t3.micro` (free tier) plus swap.
- Attach an **Elastic IP**, and point a DNS `A` record at it (e.g. `catan.yourdomain.com`).
- Security Group:
  - `22` from **your IP only**
  - `80` and `443` from anywhere
  - (If self-hosting TURN: `3478` TCP/UDP plus your relay UDP range)
  - **Do not** open `8080`.

**2. Install Docker and add swap**
```bash
sudo apt update && sudo apt -y upgrade
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
# 2 GB swap (needed on 1 GB instances)
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**3. Get the code and configure it**
```bash
git clone <your-repo> catan && cd catan
cp .env.example .env && chmod 600 .env
nano .env   # set ROOM_CODE, PUBLIC_URL=https://catan.yourdomain.com, TURN_*, DEBUG_MIN_PLAYERS=3
```
In `docker-compose.yml`, bind the app to localhost only, so it is reachable only through the proxy:
```yaml
    ports:
      - "127.0.0.1:8080:8080"
```

**4. Start the app**
```bash
docker compose up -d --build
curl -s http://127.0.0.1:8080/health
```

**5. Set up HTTPS with Caddy** (automatic Let's Encrypt; WebSockets are proxied without extra config)
```bash
sudo apt install -y caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
catan.yourdomain.com {
    encode gzip
    reverse_proxy 127.0.0.1:8080
}
EOF
sudo systemctl reload caddy
```
Open `https://catan.yourdomain.com` 🎲

**6. Operations**
```bash
# Update (keeps the game state)
git pull && docker compose up -d --build
# Logs
docker compose logs -f --tail=100
# Back up the game state
docker cp private-catan:/data/room.json ./room-$(date +%F).json
# Restore
docker cp ./room-YYYY-MM-DD.json private-catan:/data/room.json && docker compose restart
```
- ⚠️ Never run `docker compose down -v`. It deletes the `catan_data` volume, which holds the saved game.
- The container has `restart: unless-stopped` and a Docker `HEALTHCHECK`, so it comes back on its own after a reboot.
- Optional: enable unattended security upgrades (`sudo apt install unattended-upgrades`).

## 7. TL;DR

- **Quick and free:** Render (Docker, `/health` check). Expect cold starts and no persistence on the free tier.
- **Free and solid:** an Oracle Cloud Always Free Arm VM, set up with the EC2 steps.
- **Best experience:** EC2 `t4g.small` + Docker Compose + Caddy (HTTPS) + a TURN server. That's about 2 GB RAM and 2 vCPU, which is more than enough for 6 players.
