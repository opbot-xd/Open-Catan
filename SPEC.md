# PRIVATE CATAN (5–6 Player) — Build Spec
 
> Audience: an autonomous coding agent. Read this entire file before writing code.
> Project: a private, browser-based Catan clone for ONE friend group (max 6 players, ONE room).
> Priorities, in order: **(1) real-time feel / zero perceived latency, (2) excellent UI/UX, (3) correct standard rules, (4) reconnect-proof, (5) built-in voice chat.**
> Non-goals: scalability, accounts, matchmaking, multiple rooms, monetization, mobile-first design, expansions (Seafarers/Cities & Knights).
> This is a personal, non-commercial project. Keep the repo private. Do not publish or host it publicly (the art assets are someone else's IP).
 
---
 
## 0. Decisions already made (do not re-ask; flag in README if you deviate)
 
| Topic | Decision |
|---|---|
| Ruleset | Standard base game **with the 5–6 player extension** (6 players needs the extended board, bigger bank, bigger dev deck) |
| Win condition | 10 VP, checked on the current player's own turn (configurable in lobby: 8–12) |
| Extra-turn rule | **Special Building Phase (SBP)**, lobby toggle, default ON (see §4.9) |
| Resource distribution | **Manual claim by clicking** (see §4.4), plus per-player "auto-collect" setting (default OFF) |
| Authority | Server-authoritative. Clients send *intents*; server validates and broadcasts. Hidden info never leaves the server. |
| Transport | Single WebSocket per client (JSON). Voice is WebRTC audio, signaled over that same socket. |
| Stack | TypeScript everywhere. Node 20+, `ws`, React 18 + Vite, Zustand, Framer Motion, three.js (+ cannon-es) for dice, Howler for sound |
| Hosting target | One small Node process serving static client + WebSocket. Dockerfile included. Deployed in the region closest to the players. |
 
---
 
## 1. Repo layout
 
```
catan/
├─ SPEC.md                    (this file)
├─ README.md                  (run/deploy instructions — you write it)
├─ package.json               (npm workspaces)
├─ packages/
│  ├─ shared/                 (pure TS, no DOM/Node APIs — runs on server AND client)
│  │  ├─ src/types.ts         (state, actions, events, messages)
│  │  ├─ src/board/           (hex math, topology, generator, harbors)
│  │  ├─ src/rules/           (reducer + validators + longest road + etc.)
│  │  ├─ src/rng.ts           (seeded PRNG, e.g. mulberry32/sfc32)
│  │  └─ test/                (vitest)
│  ├─ server/
│  │  ├─ src/index.ts         (HTTP static + WS)
│  │  ├─ src/room.ts          (single room, presence, seats, persistence)
│  │  ├─ src/persist.ts       (atomic JSON snapshot to DATA_DIR)
│  │  └─ src/signaling.ts     (WebRTC relay)
│  └─ client/
│     ├─ src/ (components, board SVG, dice 3D, hand, trade, voice, audio, store)
│     └─ public/assets/       (processed images, sounds)
├─ assets-src/                (git clone of the reference art repo — see §8)
├─ tools/
│  ├─ bots.ts                 (headless WS bots that play full games — load/regression test)
│  └─ build-assets.ts         (asset manifest builder)
├─ Dockerfile
└─ .env.example
```
 
---
 
## 2. Environment variables (`.env.example`)
 
```
ROOM_CODE=changeme           # the only room; players must enter this to get in
PORT=8080
DATA_DIR=./data              # game snapshot persisted here
PUBLIC_URL=https://example.com
STUN_URLS=stun:stun.l.google.com:19302
TURN_URLS=                   # turn:host:3478,turns:host:5349  (REQUIRED for reliable voice, see §7)
TURN_USERNAME=
TURN_CREDENTIAL=
DEBUG_MIN_PLAYERS=3          # set to 1 to test alone
```
 
---
 
## 3. Server architecture & latency budget
 
**Budget:** click → visual feedback ≤ 16 ms (local). Click → every other client updated ≤ 100 ms on same-region links. Server processing per action ≤ 5 ms.
 
Rules to hit it:
1. `ws` with `perMessageDeflate: false`, `socket.setNoDelay(true)`. No polling, no HTTP for gameplay.
2. App-level heartbeat every 3 s, drop at 9 s. Show live ping in UI.
3. Client auto-reconnect with fast backoff (250 ms → 500 → 1000 cap), then request a full snapshot. UI shows non-blocking "reconnecting…" pill, never a modal.
4. Send **events/patches**, not full state, in steady state. Include `stateVersion`; client detects gaps and asks for a snapshot.
5. **Optimistic local UI** for purely cosmetic things (hover previews, placement ghost, button press states). Never optimistically mutate authoritative state; instead make server round-trips so fast it doesn't matter.
6. Per-recipient **redacted views**: each client gets only its own hand and dev cards. Others: counts only.
7. Persist snapshot to disk after each action (debounced ≤ 250 ms, atomic write: tmp file + rename). On boot, load it. Crash/restart must not lose the game.
8. Dice and shuffles use `crypto.randomInt`/`crypto.getRandomValues` on the server only.
 
### 3.1 Identity, seats, rejoin
- On first join the client gets a `playerToken` (UUID, stored in `localStorage`) and sends it in the `hello` message every connect.
- The seat is bound to the token and **reserved indefinitely** after disconnect.
- Token lost (cleared storage / new device): the lobby shows disconnected seats as "Claim this seat". Claiming requires the room code and the seat's current name typed in; also any connected player can click "Kick/free this seat" (friends-only trust model).
- Reconnect restores everything: hand, pending claims, open trade offers, voice (auto re-join if they were in voice).
 
### 3.2 Disconnect handling during a game
- Game never auto-ends. A banner shows "<Name> disconnected" with a live timer.
- If the **current** player is gone > 60 s, everyone sees a "Skip their turn" button (any connected player may press it; server auto-ends their turn, auto-completes pending robber move/discard randomly).
- Pending discards for a disconnected player auto-resolve at random after 20 s.
- Pending **claims** for a disconnected player are auto-claimed.
- Pending trade offers involving them are cancelled.
 
### 3.3 Wire protocol (JSON; define precise zod/TS schemas in `shared`)
Client → server: `hello`, `setName`, `setColor`, `ready`, `lobbySettings`, `startGame`, `action` (with `clientSeq`), `chat`, `emoji`, `ping`, `rtc` (signaling), `voiceState`.
Server → client: `welcome`, `snapshot`, `events` (array, with `stateVersion`), `actionRejected` (with reason + `clientSeq`), `presence`, `chat`, `rtcPeers`, `rtc`, `pong`.
 
Every rule action is a discriminated union, e.g. `{type:'buildRoad', edge}`, `{type:'rollDice'}`, `{type:'claim', resource}`, `{type:'offerTrade', ...}`.
 
---
 
## 4. Rules (authoritative; implement in `packages/shared/src/rules`)
 
Implementation style: pure `applyAction(state, playerId, action) => { state, events } | { error }`. 100% deterministic given the inputs (randomness is passed in or resolved by the server and recorded as events). The client imports the same module to show legal-move highlights.
 
### 4.1 Components (5–6 player extension)
- **Board:** 30 land hexes in rows of **3-4-5-6-5-4-3** (pointy-top hexes), surrounded by ocean.
  - Terrain: **6 Forest (Lumber), 6 Pasture (Wool), 6 Fields (Grain), 5 Hills (Brick), 5 Mountains (Ore), 2 Desert**.
  - **28 number tokens:** 2×2, 3×3, 4×3, 5×3, 6×3, 8×3, 9×3, 10×3, 11×3, 12×2. (No 7.)
  - **Harbors:** 11 (default config: 6 generic 3:1 and 5 resource-specific 2:1, one per resource). Config-driven, `shared/src/board/config.ts`. Verify against the Catan wiki and the physical 5–6 extension if you can; the exact count should be one constant to change.
- **Bank:** 24 of each resource (Lumber, Brick, Wool, Grain, Ore).
- **Development deck (34):** 20 Knight, 5 Victory Point, 3 Road Building, 3 Year of Plenty, 3 Monopoly.
- **Per player (6 colors: red, blue, orange, white, green, brown):** 5 settlements, 4 cities, 15 roads.
- **Special cards:** Longest Road (2 VP), Largest Army (2 VP). Robber.
- **Dice:** two six-sided.
 
### 4.2 Building costs
| Item | Cost | VP |
|---|---|---|
| Road | 1 Lumber + 1 Brick | 0 |
| Settlement | 1 Lumber + 1 Brick + 1 Wool + 1 Grain | 1 |
| City (replaces own settlement) | 3 Ore + 2 Grain | 2 |
| Development card | 1 Ore + 1 Wool + 1 Grain | (VP cards: 1) |
 
Piece limits apply (can't build with 0 pieces left). Upgrading to a city returns the settlement piece to the player's supply.
 
### 4.3 Setup
1. Lobby: players pick name + color; host starts. Turn order is randomized (server) and shown with a reveal animation.
2. Snake draft: each player places 1 settlement + 1 adjoining road in turn order, then again in reverse order.
3. Distance rule: no settlement on a vertex adjacent to another settlement/city (no two settlements with only one edge between them). Applies in setup too.
4. **Second settlement grants one resource per adjacent producing hex** (desert gives nothing). In setup this is auto-granted with the card-fly animation (the manual claim mechanic only applies to dice production).
5. The player who placed last in the reverse pass takes the first normal turn.
 
### 4.4 Turn flow and the MANUAL RESOURCE CLAIM mechanic (custom, requested)
A normal turn:
1. *(Optional, before rolling)* Play 1 Knight (if bought on an earlier turn).
2. **Roll dice** (server rolls; all clients play the same animation — see §6.3).
3. **Non-7 result:** the server computes each player's *entitlements* from the matching hexes (settlement = 1, city = 2, hex with robber produces nothing), then applies the **bank shortage rule**: if the bank cannot cover everyone's total for a resource, and only one player is owed that resource, that player gets whatever is left; if multiple players are owed it, **nobody** gets that resource that roll. Entitled cards are **reserved** in the bank as *pending claims*, not yet in anyone's hand.
4. **Claiming:** each player sees glowing badges on the hexes that paid out for them (e.g. "+2 Lumber") and a matching highlight on the bank's resource pile. **Clicking the resource (hex badge or bank pile) once claims everything owed to them of that resource**; the cards fly from the bank pile into their hand. A "Collect all" button is also provided. A player may **choose not to claim** (this is the point of the feature, e.g. they want to skip a resource).
5. **Claim expiry:** unclaimed pending cards return to the bank at the **start of the next dice roll** (so Special Building players can still claim before building). Everyone can see "X has unclaimed resources" next to that player's name while claims are pending.
6. Per-player setting **Auto-collect** (default off) claims instantly. Disconnected players are auto-claimed.
7. **Roll of 7:** nobody produces. Every player with **> 7 cards** must discard half (rounded down) (private picker UI, countdown optional). Then the roller **moves the robber** to any other hex and **steals one random card** from a player with a settlement/city adjacent to it (server picks; only thief and victim learn which card; others see "stole a card").
8. **Trade & build in any order:** trade with players (§4.6), trade with the bank/harbors (§4.7), build, buy dev cards, play dev cards (limits in §4.8).
9. **End turn** (button / Space). Then SBP if enabled (§4.9), then the next player.
 
The resource *card count* of every player is always public. Contents are private.
 
### 4.5 Robber & Knights
- Robber starts on a desert (pick randomly if there are 2).
- Moving the robber is mandatory on a 7 or Knight; it must move to a *different* hex.
- If the destination has adjacent opponents with cards, the mover must pick one victim to steal from (UI: click the victim's pieces/avatar).
- Knight cards (played on your turn only; may be played before the roll) move the robber the same way and count toward **Largest Army: first player with ≥ 3 played Knights takes it; it moves only when someone strictly exceeds the holder.**
 
### 4.6 Player-to-player trading
- **Only the current player can propose** trades, and only the current player can be one side of any trade (others cannot trade among themselves).
- Offer UI: pick give/get quantities, target = everyone or specific players. Recipients see a non-blocking toast/panel with Accept / Decline / Counter. First valid accept wins; server revalidates both hands at accept time.
- The proposer can cancel any time. Multiple concurrent offers allowed; accepting one invalidates conflicting ones.
- Optionally show recipients' "interested" emoji quick-reactions before they accept.
- No gifting for nothing (must give ≥ 1 and get ≥ 1).
 
### 4.7 Maritime trade (current player, on own turn)
- 4:1 default; 3:1 with any generic harbor on one of your settlements/cities; 2:1 with the matching resource harbor. Bank must have the requested resource.
- Show a clear "best available rate" per resource in the UI.
 
### 4.8 Development cards
- Bought from the face-down deck (top card revealed privately to the buyer).
- **Cannot be played the turn they are bought** (except VP cards; VP are never "played" but held hidden and counted; if they put a player at ≥ target VP, they auto-reveal on that player's turn and win).
- **Max one non-VP dev card played per turn** (a Knight played before rolling counts).
- Road Building: place 2 free roads (fewer if no legal spots/pieces).
- Year of Plenty: take any 2 resources from the bank (limited by bank stock).
- Monopoly: name a resource; all other players give you all of that resource. Show a satisfying animation; reveal the count taken.
- Knight: see §4.5.
 
### 4.9 Special Building Phase (SBP) — lobby toggle, default ON
Matches the official 5–6 player rule, with the user's variation exposed as sub-options:
- After the current player ends their turn, **each other player, in clockwise order starting from the player to the left, gets a short build window** (before the next normal turn starts).
- During their window a player may: **build roads/settlements/cities and buy development cards.**
- **No trading** (player or maritime) during SBP.  *(sub-option: `sbpAllowMaritime`, default false)*
- **Playing development cards during SBP:** *(sub-option `sbpAllowPlayDevCards`, default **true** as per the group's house rule; the official rule is false)*.
- Each window has a visible countdown (default 30 s, configurable 10–90 s) and a big **Pass** button. A player who can't afford anything is auto-skipped after 1.5 s (with a quick "no builds possible" nudge) to keep the pace snappy.
- Dice are NOT rolled in SBP. Win condition is only checked on a player's own normal turn.
- If the toggle is OFF: no SBP at all, turn passes straight to the next player.
- **The group must confirm the exact intended SBP behavior** (see open questions in the kickoff prompt). Implement the above as defaults.
 
### 4.10 Longest Road
- A single continuous path of ≥ 5 road segments; first to reach it takes the card (2 VP).
- Opponent settlements/cities on a vertex **break** the path through that vertex (your own do not).
- Compute with a DFS over road edges (longest simple path by edges, vertices may repeat but edges may not). Handle cycles properly.
- Holder only loses it if another player's road is **strictly longer**. If the holder's road is broken and several players tie for the new longest (all ≥ 5), nobody gets the card unless the original holder is among the tied players (then they keep it). If exactly one player has the new strict longest (≥ 5), they take it.
- Recompute after every road/settlement/city placement.
 
### 4.11 Victory
- First player to reach the target VP **on their own turn** wins. (VP = settlements + 2×cities + hidden VP cards + 2 for Longest Road + 2 for Largest Army.)
- Game-over screen: winner celebration, full VP breakdown, reveal all hidden VP cards, stats (rolls histogram, resources produced per player, robber hits, trades), "Rematch" button (same seats, new random board, same settings).
 
### 4.12 Misc validations
Server must reject: out-of-turn actions, wrong phase, insufficient resources/pieces, illegal placements (distance rule, road not connected to your network/pieces, building on ocean), road placed on an edge that already has a road, etc. Return a human-readable reason; the client shows it as a quick shake + toast.
 
---
 
## 5. Board generation (algorithm)
 
**Geometry:** axial/cube coords, pointy-top, rows 3-4-5-6-5-4-3. Derive vertices (6 per hex, deduplicated) and edges (6 per hex, deduplicated) with canonical IDs. Provide adjacency maps: hex→vertices, vertex→hexes/edges/vertices, edge→vertices/hexes.
 
**Generator (`generateBoard(seed, options)`):**
1. Create a seeded PRNG (sfc32/mulberry32) from a server-provided seed (shown in the lobby so a board can be reproduced).
2. Fisher–Yates shuffle the terrain bag (30 tiles) onto the 30 hex slots.
3. Shuffle the 28 number tokens onto the 28 non-desert hexes.
4. **Hard constraints** (reject and retry):
   - No two adjacent hexes both have a red number (6 or 8).
   - The two deserts are not adjacent.
5. **Soft "fairness" constraints** (when option `balanced = true`, default): hill-climb/anneal by swapping tokens (and occasionally tiles) for up to ~5,000 iterations, minimizing a penalty:
   - + adjacent hexes with the same number
   - + adjacent hexes with the same resource beyond cluster size 2
   - + variance in total pip count (probability dots) between the five resources (every resource should have comparable total pips)
   - + 2s/12s clumped near each other
   - + vertices with ≥ 14 pips (too-strong) or all-low spots (≤ 3 pips) beyond a small tolerance
   Accept the board when hard constraints hold and penalty < threshold; fall back to the best seen after the iteration cap.
   With `balanced = false`: pure shuffle with hard constraints only.
6. **Harbors:** list coastal edges clockwise; pick 11 slots with roughly even spacing (random rotation, gaps alternating between 2 and 3 edges so none share a vertex); assign types by shuffling the harbor bag (6 generic + 5 specific), preventing two identical specific harbors adjacent. Each harbor serves exactly the two vertices of its edge.
7. Lobby has **"Reroll board"** (host) with a live preview; also a "Pure random" toggle. Seed is displayed and copyable.
8. Unit-test the generator: run 10,000 seeds, assert hard constraints always hold and report fairness stats.
 
---
 
## 6. UI / UX spec
 
Desktop-first (≥ 1280×720), must also be fully playable on tablets/phones in landscape. Smooth 60 fps. Dark/warm tabletop look: wood table, felt dice tray, soft shadows, subtle paper-grain overlay. Respect `prefers-reduced-motion`. Keyboard shortcuts: **Space** roll / end turn, **B** build menu, **T** trade, **D** buy dev card, **V** push-to-talk, **Esc** cancel.
 
### 6.1 Screens
1. **Gate:** room code input (remembered once accepted).
2. **Lobby:** 6 seat cards; each shows color, editable name (inline, live-synced), ready state, connection dot, voice dot. Color picker: 6 colors, uniqueness enforced live, with a lock animation when taken. Host controls (settings in a side panel, all changes live-synced): SBP toggle + sub-options, target VP, turn timer (off/60/90/120 s), balanced board toggle, reroll board, **board preview**, random turn order. "Start game" when ≥ min players (3) are ready. **Voice lobby is available here already** (join voice before the game starts).
3. **Game table** (below).
4. **Game over.**
 
### 6.2 Game table layout
- **Center:** the board (SVG, pan/zoom with wheel/pinch, double-click to recenter; board auto-fits). Ocean frame, harbors drawn with ports/ships and rate labels. Number tokens with pip dots (6/8 in red). Hover shows valid placement ghosts with a snap radius; **click to place directly, with a brief "Confirm" mini-popup only for cities and Road-Building** (avoid misclick pain while staying fast; make this a user setting).
- **Top bar:** turn-order ribbon. Each player chip: avatar/color, name, VP (public VP only), card count, dev-card count, played Knights, longest road length, trophy icons for Longest Road / Largest Army, **voice speaking ring**, connection dot, pending-claims dot. Active player chip is enlarged and glowing, with an optional timer arc.
- **Bottom:** your hand — resource cards fanned, grouped by type, with count stacks, hover lift; dev cards separate with "new" (not yet playable) badges. Build bar with Road/Settlement/City/Dev Card buttons showing cost, disabled-with-tooltip reasons, remaining pieces count.
- **Right dock:** Trade panel (offer builder, incoming offers stack, harbor rates), Bank panel (shows each resource's remaining count; pending-claim highlight), Event log + chat (tabs).
- **Left-bottom:** dice tray (felt) and **Roll** button (big, pulsing when it's your turn).
- **Toasts:** "Your turn", discard prompts, robber prompts, invalid-move reasons.
- **Tab title + sound ping** when it becomes your turn / you're offered a trade / you must discard.
- Colorblind support: every player color also has a unique piece *shape/pattern* variant and an optional high-contrast mode.
 
### 6.3 Dice (realistic feel)
- Two 3D dice (three.js + cannon-es) in the felt tray, rendered in a small overlay canvas.
- The **server decides the result**, sends `{rollId, seed, d1, d2}`. Every client plays the *same* throw: seeded impulse/spin → physics sim → bounce off the tray walls → settle. Then **re-map the die face textures so the face that ended up on top shows the server's value** (the "rigged physics" trick: the sim is real, the result is guaranteed). Different clients' sim divergence doesn't matter; the shown result is always correct.
- Details: shake/rattle sound at throw, clicky bounces, subtle camera shake, dust-free. 1.2–2 s total. Result chip with total (e.g. "8") slides in; if 7, a dramatic robber sting; if 6/8, red flash.
- Game state advances immediately on the server; the client **queues** gameplay-visible changes (hex glows, claim badges) until the animation settles so nothing spoils the throw.
- Pre-roll: roller can click-hold to "shake" (dice jiggle) and release to throw (cosmetic, toggleable).
 
### 6.4 Animations & polish (all cheap, all required)
- Piece placement: drop-in with a small squash, tiny dust ring, **thunk** sound.
- Robber: hop arc to the destination, ground shake, hex dims.
- Card claim: card flies bank → hand along a curve with a slight stagger.
- Hex production glow synced to the roll.
- Longest Road: path lights up with a traveling shimmer; card badge flips to the new owner.
- Monopoly/Year of Plenty/Road Building: bespoke short animations.
- Smooth reconnects: no layout jump. Skeletons/shimmers only during first load.
- Sound design: dice, cards, build, robber, turn ping, trade accepted, victory (Howler.js, with a master volume + mute; synthesize with WebAudio if free samples aren't available).
 
### 6.5 Voice lobby UI
- Persistent voice bar: Join/Leave voice, mic mute, deafen, push-to-talk (hold V) toggle, input/output device pickers, mic level meter + test tone.
- Per-player volume slider (hover/click on chip). Speaking indicator ring on chips (WebAudio analyser, threshold + hysteresis). A "Voice" tab lists who is in voice and their connection quality (RTT/packet loss).
 
---
 
## 7. Voice chat (WebRTC)
 
- **Full mesh**: 6 people = 5 peer connections each, audio only. Trivial for modern browsers.
- Signaling via the existing WebSocket (`rtc` messages relayed by the server between seats). Use the **perfect negotiation** pattern; support ICE restart on network change/reconnect.
- Audio: Opus mono, ~32 kbps, DTX on, `echoCancellation`, `noiseSuppression`, `autoGainControl` enabled, 20 ms ptime. Jitter buffer left at browser defaults.
- ICE servers from env (`STUN_URLS`, `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`). **A TURN server is effectively required** (CGNAT/mobile networks block direct P2P for some players). Document two options in the README: (a) self-host `coturn` on the same VPS (include a sample `turnserver.conf` and open ports), or (b) a free-tier managed TURN service (Cloudflare Calls TURN, Metered, etc.).
- Voice membership is independent of game seat; leaving voice never affects the game. Auto-rejoin voice after a reconnect if the user was in voice before.
- `getUserMedia` requires **HTTPS** (or localhost). The README must cover HTTPS (reverse proxy such as Caddy, or hosting platform TLS).
 
---
 
## 8. Assets
 
Reference art repo (private use only): https://github.com/BryantCabrera/Settlers-of-Catan — folder `resources/imgs`. Rules reference: https://catan.fandom.com/wiki/Catan
 
1. `git clone https://github.com/BryantCabrera/Settlers-of-Catan assets-src` and **inventory every file in `resources/imgs`**.
2. Write `tools/build-assets.ts` that produces `packages/client/public/assets/` plus `manifest.json` mapping **logical asset names → files**:
   hex tiles (forest, pasture, fields, hills, mountains, desert), ocean, number tokens 2–12, robber, harbor icons (generic + 5 resources), settlement/city/road per color, resource cards (5) + card back, dev card back + 5 dev faces, dice faces, UI icons.
3. The repo is the 4-player base set, so it will NOT cover everything. For missing/extra items (green & brown pieces, extra harbors, anything absent), either **recolor existing sprites** (hue-shift in canvas/SVG filters at build time) or **draw clean vector SVGs** in a matching style. Document the gaps in `ASSETS.md`.
4. **Fallback:** every asset has a procedural vector fallback so the game still runs with an empty `assets-src`. Compress images (WebP/AVIF), preload with a progress bar, and cache aggressively (long-lived immutable cache headers on hashed filenames).
5. Sounds: synthesize with WebAudio or use CC0 packs (e.g. Kenney, freesound CC0). Record sources/licenses in `ASSETS.md`.
 
---
 
## 9. Testing & acceptance
 
### 9.1 Rules unit tests (vitest) — all must exist and pass
Distance rule · road connectivity · setup snake order and second-settlement payout · production with settlement/city · bank shortage rule (single owed player vs several) · robber blocks production · 7 discard (round down, >7 only) · steal visibility · knight pre-roll · Largest Army transfer (strictly greater) · Longest Road with cycles, branches, and **opponent-settlement breaks** and tie-resolution rules · dev card same-turn restriction, one-per-turn, VP exception · Road Building edge cases (0/1 legal spots) · Year of Plenty vs bank stock · Monopoly · maritime rates (4/3/2) · trade validation incl. race (two simultaneous accepts) · SBP order, no-trade, pass/auto-skip, sub-options · win check only on own turn · piece-supply limits.
 
### 9.2 Board tests
10k-seed generator run: hard constraints always hold, token/tile counts exact, harbors don't share vertices, determinism per seed.
 
### 9.3 End-to-end
- `tools/bots.ts`: 6 headless bots that connect over WebSocket, join the room, and play **complete games** with random legal moves (including trades, robber, dev cards, SBP). Run 50 games: no desyncs, no rule-engine exceptions, no hidden info leaked (assert that redacted views never contain other players' hands).
- Kill/restart the server mid-game: game resumes from disk. Drop and restore a client mid-turn, mid-discard, and mid-trade: state is correct.
- Measure and print p50/p95 action→broadcast latency in the bot run (target p95 < 20 ms server-side on localhost).
- Manual smoke checklist in README (voice between two browsers, reconnect, dice sync across tabs).
 
### 9.4 Definition of done
Six real people can open one URL, enter the room code, set names/colors, talk on voice with no Discord, play a full 6-player game with the Special Building Phase, survive one person refreshing and one person losing wifi, and the dice/cards/placement all feel instant.
 
---
 
## 10. Milestones (commit after each; keep the app runnable at every step)
 
1. **Scaffold:** workspaces, TS configs, lint, vitest, dev scripts (`npm run dev` runs server+client), Dockerfile skeleton.
2. **Shared engine:** hex math, topology, board generator, rules reducer, full unit-test suite (§9.1, §9.2).
3. **Server + lobby:** room gate, seats, names/colors, host settings, reconnect tokens, persistence, presence.
4. **Client lobby + board render:** SVG board with assets, pan/zoom, setup phase placement with ghosts.
5. **Core loop:** turns, dice (3D, synced), manual claim mechanic, robber/discard, building, bank panel.
6. **Trading & dev cards, SBP, Longest Road/Largest Army UI, win screen.**
7. **Voice:** signaling, mesh audio, controls, speaking rings, TURN config + README.
8. **Polish:** animations, audio, toasts, shortcuts, colorblind mode, responsive layout.
9. **Hardening:** bots, kill/restart tests, latency measurement, README (run, deploy, HTTPS, TURN).
 
---
 
## 11. Working agreements for the agent
- Start by posting a short plan (stack confirmation, risks, anything in this spec that is ambiguous) and then proceed without waiting unless truly blocked.
- Keep the rules engine pure and heavily tested; UI never decides rules.
- Don't over-engineer for scale (single room, single process). Do over-engineer for **feel**.
- Don't add accounts, databases, or analytics.
- Keep a `DECISIONS.md` for any deviation from this spec and a `TODO.md` for known gaps.
- Prefer small, reviewable commits with clear messages.
 