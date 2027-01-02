import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import {
  applyAction,
  chooseSmartBotAction,
  computeTotalVP,
  createBotMemory,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  createRng,
  getActivePlayerId,
  getIncomingTradeOffers,
  observeBotEvents,
  PLAYER_COLORS,
  redactEvent,
  redactState,
  startGameState,
} from '../packages/shared/dist/index.js';

function runSingleGame(seed, playerCount, boardSize, challengerSeat, challengerCfg, baselineCfg) {
  const settings = createDefaultSettings(seed, playerCount);
  settings.boardSize = boardSize;
  const lobby = createLobbyState(settings);
  const ids = [];
  for (let i = 0; i < playerCount; i++) {
    const id = `p${i}`;
    ids.push(id);
    lobby.players[id] = createPlayerState(id, i, id, PLAYER_COLORS[i], i === 0, true);
  }

  let state = startGameState(lobby, ids, `${seed}-deck`, 0, false).state;
  const rng = createRng(`${seed}-dice`);

  const memories = new Map();
  for (let i = 0; i < playerCount; i++) {
    const cfg = i === challengerSeat ? challengerCfg : baselineCfg;
    memories.set(ids[i], createBotMemory(cfg));
  }

  const challengerId = ids[challengerSeat];
  let steps = 0;
  const MAX_STEPS = playerCount >= 5 ? 3600 : 2800;
  let challengerDecisionMs = 0;
  let challengerDecisions = 0;

  const makeRngCtx = () => ({
    rollDice: () => ({
      d1: Math.floor(rng() * 6) + 1,
      d2: Math.floor(rng() * 6) + 1,
      seed: `${seed}-r${steps}`,
      rollId: `r-${steps}`,
    }),
    pickIndex: (n) => Math.floor(rng() * n),
    now: steps * 100,
  });

  while (state.phase !== 'gameover' && steps < MAX_STEPS) {
    steps++;
    let actorId = null;

    for (const pid of state.turnOrder) {
      const p = state.players[pid];
      const pending =
        p.pendingClaims.lumber +
        p.pendingClaims.brick +
        p.pendingClaims.wool +
        p.pendingClaims.grain +
        p.pendingClaims.ore;
      if (pending > 0) {
        actorId = pid;
        break;
      }
    }

    if (!actorId && state.phase === 'discard') {
      for (const pid of state.turnOrder) {
        if ((state.discardRequired[pid] ?? 0) > 0) {
          actorId = pid;
          break;
        }
      }
    }

    if (!actorId && state.phase === 'main' && state.tradeOffers.length > 0) {
      for (const pid of state.turnOrder) {
        const view = redactState(state, pid);
        if (getIncomingTradeOffers(view, pid).length > 0) {
          actorId = pid;
          break;
        }
      }
    }

    if (!actorId) actorId = getActivePlayerId(state);
    if (!actorId) break;

    const view = redactState(state, actorId);
    const mem = memories.get(actorId);
    const t0 = actorId === challengerId ? performance.now() : 0;
    const action = chooseSmartBotAction(view, actorId, mem);
    if (actorId === challengerId) {
      challengerDecisionMs += performance.now() - t0;
      challengerDecisions++;
    }
    if (!action) break;

    let res = applyAction(state, actorId, action, makeRngCtx());
    if ('error' in res) {
      const fallback =
        state.phase === 'main'
          ? { type: 'endTurn' }
          : state.phase === 'sbp'
            ? { type: 'passSbp' }
            : null;
      if (!fallback) break;
      res = applyAction(state, actorId, fallback, makeRngCtx());
      if ('error' in res) break;
    }

    state = res.state;
    if (res.events.length > 0) {
      for (const pid of state.turnOrder) {
        const redactedEvents = res.events.map((e) => redactEvent(e, pid));
        observeBotEvents(memories.get(pid).tracker, redactState(state, pid), redactedEvents);
      }
    }
  }

  const challengerVP = computeTotalVP(state, challengerId);
  let baseVpSum = 0;
  for (const pid of ids) {
    if (pid !== challengerId) baseVpSum += computeTotalVP(state, pid);
  }

  return {
    challengerWon: state.winnerId === challengerId,
    challengerVP,
    avgBaselineVP: baseVpSum / (playerCount - 1),
    turns: state.turnNumber,
    challengerDecisionMs,
    challengerDecisions,
    timedOut: state.phase !== 'gameover',
  };
}

const { boardIndices, seedPrefix, playerCount, boardSize, challengerCfg, baselineCfg } = workerData;

let wins = 0;
let games = 0;
let vpChallenger = 0;
let vpBaseline = 0;
let turnsSum = 0;
let decMs = 0;
let decCount = 0;
let timeouts = 0;

for (const b of boardIndices) {
  const seed = `${seedPrefix}-b${b}`;
  for (let seat = 0; seat < playerCount; seat++) {
    const out = runSingleGame(seed, playerCount, boardSize, seat, challengerCfg, baselineCfg);
    games++;
    if (out.challengerWon) wins++;
    vpChallenger += out.challengerVP;
    vpBaseline += out.avgBaselineVP;
    turnsSum += out.turns;
    decMs += out.challengerDecisionMs;
    decCount += out.challengerDecisions;
    if (out.timedOut) timeouts++;
  }
}

parentPort.postMessage({
  wins,
  games,
  vpChallenger,
  vpBaseline,
  turnsSum,
  decMs,
  decCount,
  timeouts,
});
