# Private Catan (5–6 Player Edition)

A private, real-time, server-authoritative browser Catan implementation for up to 6 friends in a single room, featuring 5–6 player rules, **Special Building Phase**, **manual resource claiming**, synced 3D physics dice, and built-in **WebRTC mesh voice chat**.

> **Private / Non-Commercial Use Only:** Do not publish or host publicly if using the reference artwork from `assets-src/`.

---

## Features

- **Real-time WebSocket Engine:** `ws` with `perMessageDeflate: false` and `TCP_NODELAY`, patch-based `stateVersion` updates, per-recipient redaction (hidden info never leaves the server).
- **5–6 Player Rules:** 30-hex board (`3-4-5-6-5-4-3`), 24-card bank piles + bank shortage rule, 34-card dev deck, 6 unique player colors + colorblind shape overlays.
- **Custom Rules:**
  - **Manual Resource Claiming:** Dice production reserves entitled cards; producing hexes & bank piles glow for you to click and draw (or skip). Unclaimed cards expire at the next dice roll. Optional per-player Auto-collect toggle.
  - **Special Building Phase (SBP):** Configurable lobby toggle (default ON) with clockwise build windows after each turn, `sbpAllowPlayDevCards` (default ON), `sbpAllowMaritime` (default OFF), and auto-skip when no builds are possible.
- **3D Rigged-Physics Dice:** Seeded `three.js` + `cannon-es` throw played identically across all clients, with top faces mapped to the server's authoritative roll.
- **Reconnect-Proof Persistence:** UUID `playerToken` in `localStorage`, atomic JSON snapshot saved to `DATA_DIR`, plus seat reclaim & 60s disconnected-turn skip.
- **Built-in WebRTC Mesh Voice:** Audio-only Opus mesh with perfect negotiation, ICE restart, mute/deafen, push-to-talk (`V`), per-player volume, speaking rings, and RTT/loss stats.

---

## Local Development

### Prerequisites
- Node.js **20+** (`v24` tested)
- npm **10+**

### Setup & Run
```bash
# 1. Install workspace dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env — set ROOM_CODE and (for solo testing) DEBUG_MIN_PLAYERS=1

# 3. Build optimized WebP/SVG assets + manifest.json
npm run build:assets

# 4. Start both server (:8080) and Vite client dev server (:5173)
npm run dev
```

Open `http://localhost:5173` in your browser(s). To test solo, set `DEBUG_MIN_PLAYERS=1` in `.env` and open multiple tabs/incognito windows.

### Production Build & Start (Single Process)
```bash
npm run build
npm start
# Serves both static client and WebSocket on http://localhost:8080
```

---

## Environment Variables (`.env`)

| Variable | Default | Description |
|---|---|---|
| `ROOM_CODE` | `changeme` | Passcode required to enter the single room |
| `PORT` | `8080` | HTTP + WebSocket listen port |
| `DATA_DIR` | `./data` | Directory for atomic `room.json` game snapshots |
| `PUBLIC_URL` | `https://example.com` | Public HTTPS origin (for deployment reference) |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs for WebRTC |
| `TURN_URLS` | *(empty)* | Comma-separated TURN URLs, e.g. `turn:turn.example.com:3478,turns:turn.example.com:5349` |
| `TURN_USERNAME` | *(empty)* | TURN username |
| `TURN_CREDENTIAL` | *(empty)* | TURN password / credential |
| `DEBUG_MIN_PLAYERS` | `3` | Minimum players required to start (`1` for solo testing) |

---

## Docker Deployment

### Quick Start (Docker Compose)
```bash
# Optional: create .env to customize ROOM_CODE (defaults to "changeme")
cp .env.example .env

# Build and start in one command
docker compose up -d --build
```
Then open `http://localhost:8080`. Game state is persisted automatically in the `catan_data` volume (`/data`).

To stop:
```bash
docker compose down
```

### Plain Docker CLI
```bash
# Build production image
docker build -t private-catan .

# Run with persistent game data volume
docker run -d \
  --name catan \
  --restart unless-stopped \
  -p 8080:8080 \
  -v catan_data:/data \
  --env-file .env \
  private-catan
```

Verify healthcheck:
```bash
curl http://localhost:8080/health
```

---

## HTTPS Setup (Required for Voice Chat)

Browsers require **HTTPS** (or `localhost`) for `navigator.mediaDevices.getUserMedia()`.

### Option 1: Caddy Reverse Proxy (Recommended for VPS)
Install [Caddy](https://caddyserver.com/) on the same VPS as Docker/Node. Caddy automatically provisions Let's Encrypt TLS certificates and proxies WebSockets natively:

```caddyfile
catan.yourdomain.com {
    reverse_proxy 127.0.0.1:8080
}
```
Open ports `80/tcp` and `443/tcp` in your VPS firewall, then run `sudo systemctl reload caddy`.

### Option 2: Managed PaaS TLS (Fly.io / Railway / Render)
Deploy the `Dockerfile` directly with a persistent volume mounted at `/data` and `PORT=8080`. Fly.io, Railway, and Render automatically terminate TLS (`https://` / `wss://`) at the edge.

---

## Voice Chat TURN Server Setup

Direct P2P WebRTC fails behind strict NATs/CGNAT/mobile hotspots. Configure **one** of the two TURN options below in `.env`:

### Option A: Self-Host `coturn` on Your VPS
1. Install `coturn`:
   ```bash
   sudo apt-get update && sudo apt-get install -y coturn
   ```
2. Edit `/etc/turnserver.conf`:
   ```ini
   listening-port=3478
   tls-listening-port=5349
   fingerprint
   lt-cred-mech
   user=catanuser:replace-with-strong-secret
   realm=turn.yourdomain.com
   cert=/etc/letsencrypt/live/turn.yourdomain.com/fullchain.pem
   pkey=/etc/letsencrypt/live/turn.yourdomain.com/privkey.pem
   min-port=49152
   max-port=65535
   no-multicast-peers
   no-loopback-peers
   ```
3. Open firewall ports:
   - `3478/tcp` & `3478/udp` (STUN/TURN)
   - `5349/tcp` (TURNS over TLS)
   - `49152:65535/udp` (TURN media relay ports)
4. Set `.env`:
   ```env
   TURN_URLS=turn:turn.yourdomain.com:3478,turns:turn.yourdomain.com:5349
   TURN_USERNAME=catanuser
   TURN_CREDENTIAL=replace-with-strong-secret
   ```

### Option B: Free-Tier Managed TURN
- **Metered.ca Open Relay / Free Tier:** Create a free project at [metered.ca](https://www.metered.ca/tools/openrelay/), copy the `turn:` / `turns:` URLs, username, and credential into `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL`.
- **Cloudflare Calls TURN:** Generate short-lived or static TURN credentials via Cloudflare Calls and paste them into `.env`.

---

## Testing & Verification

```bash
# Unit tests (rules engine + 10,000-seed board generator)
npm test

# Type-check & build all packages
npm run build
npm run lint

# Run 50 complete 6-player games with headless WS bots + latency & leak checks
npm run bots

# Run SIGKILL server recovery & client disconnect/rejoin resilience suite
npx tsx tools/test-resilience.ts
```

---

## Manual Smoke Test Checklist

1. **Synced 3D Dice Across Tabs:** Open 2+ browser tabs in the same room, start a game, roll dice — confirm both tabs animate the same throw and settle on the exact server numbers before hex production badges appear.
2. **Manual Resource Claiming:** Roll a producing number with Auto-collect OFF — verify hexes & bank piles glow, clicking claims cards with flying animation, and skipping a claim returns cards to the bank on the next roll.
3. **Refresh & Wi-Fi Drop Recovery:** Refresh one player's tab mid-turn and drop/restore network on another — confirm instant return to the exact seat, hand, and active game state, and verify the 60s "Skip their turn" banner appears when the active player stays offline.
4. **Voice Chat Between Two Browsers:** Open two HTTPS (or `localhost`) browser sessions, click **Join Voice**, verify speaking rings light up, mute/deafen/push-to-talk (`V`) and per-player volume sliders work, and verify audio survives a page refresh (auto-rejoin voice).
