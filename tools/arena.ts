/**
 * Multi-Core Mirrored-Seat Headless Catan Self-Play Arena, Ablation & Weight Optimizer.
 *
 * Uses Node `worker_threads` across CPU cores running compiled `@catan/shared/dist`
 * for ~12-15x faster benchmarking (400-1000+ mirrored games in seconds!).
 *
 * Usage:
 *   npm -w packages/shared run build
 *   npx tsx tools/arena.ts --boards 100 --players 4          # 400 mirrored games
 *   npx tsx tools/arena.ts --ablate --boards 60 --players 4  # feature-by-feature ablation (240 games each)
 *   npx tsx tools/arena.ts --tune --boards 50 --iters 20     # self-play weight optimization
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import {
  BASELINE_BOT_CONFIG,
  createRng,
  DEFAULT_BOT_CONFIG,
  type BotConfig,
} from '../packages/shared/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.join(__dirname, 'arena-worker.mjs');

export interface ArenaStats {
  games: number;
  wins: number;
  winRate: number;
  expectedWinRate: number;
  zScore: number;
  avgChallengerVP: number;
  avgBaselineVP: number;
  vpDelta: number;
  avgTurns: number;
  avgMsPerDecision: number;
  timeouts: number;
  elapsedSec: number;
}

interface WorkerSummary {
  wins: number;
  games: number;
  vpChallenger: number;
  vpBaseline: number;
  turnsSum: number;
  decMs: number;
  decCount: number;
  timeouts: number;
}

export async function runMirroredArenaParallel(
  boards: number,
  playerCount: number,
  boardSize: 'standard' | 'large',
  challengerCfg: BotConfig,
  baselineCfg: BotConfig,
  seedPrefix = 'arena',
  concurrency = Math.max(1, Math.min(10, os.cpus().length - 4)),
): Promise<ArenaStats> {
  const tStart = performance.now();
  const numWorkers = Math.min(concurrency, boards);
  const buckets: number[][] = Array.from({ length: numWorkers }, () => []);
  for (let b = 0; b < boards; b++) {
    buckets[b % numWorkers].push(b);
  }

  const results = await Promise.all(
    buckets.map(
      (boardIndices) =>
        new Promise<WorkerSummary>((resolve, reject) => {
          const w = new Worker(WORKER_PATH, {
            workerData: {
              boardIndices,
              seedPrefix,
              playerCount,
              boardSize,
              challengerCfg,
              baselineCfg,
            },
          });
          w.on('message', (msg: WorkerSummary) => resolve(msg));
          w.on('error', reject);
          w.on('exit', (code) => {
            if (code !== 0) reject(new Error(`Arena worker exited with code ${code}`));
          });
        }),
    ),
  );

  let wins = 0;
  let games = 0;
  let vpChallenger = 0;
  let vpBaseline = 0;
  let turnsSum = 0;
  let decMs = 0;
  let decCount = 0;
  let timeouts = 0;

  for (const r of results) {
    wins += r.wins;
    games += r.games;
    vpChallenger += r.vpChallenger;
    vpBaseline += r.vpBaseline;
    turnsSum += r.turnsSum;
    decMs += r.decMs;
    decCount += r.decCount;
    timeouts += r.timeouts;
  }

  const expectedWinRate = 1 / playerCount;
  const winRate = games > 0 ? wins / games : 0;
  const stdErr = Math.sqrt((expectedWinRate * (1 - expectedWinRate)) / Math.max(1, games));
  const zScore = stdErr > 0 ? (winRate - expectedWinRate) / stdErr : 0;

  return {
    games,
    wins,
    winRate,
    expectedWinRate,
    zScore,
    avgChallengerVP: vpChallenger / Math.max(1, games),
    avgBaselineVP: vpBaseline / Math.max(1, games),
    vpDelta: (vpChallenger - vpBaseline) / Math.max(1, games),
    avgTurns: turnsSum / Math.max(1, games),
    avgMsPerDecision: decMs / Math.max(1, decCount),
    timeouts,
    elapsedSec: (performance.now() - tStart) / 1000,
  };
}

function formatStats(label: string, s: ArenaStats): string {
  const pct = (s.winRate * 100).toFixed(1);
  const exp = (s.expectedWinRate * 100).toFixed(1);
  const sign = s.vpDelta >= 0 ? '+' : '';
  return (
    `[${label}] ${s.wins}/${s.games} wins (${pct}% vs ${exp}% base, z=${s.zScore.toFixed(2)}) | ` +
    `VP ${s.avgChallengerVP.toFixed(2)} vs ${s.avgBaselineVP.toFixed(2)} (${sign}${s.vpDelta.toFixed(2)}) | ` +
    `turns=${s.avgTurns.toFixed(1)} | ${s.avgMsPerDecision.toFixed(2)}ms/dec | ` +
    `to=${s.timeouts} | ${s.elapsedSec.toFixed(1)}s`
  );
}

async function runAblation(boards: number, players: number, size: 'standard' | 'large'): Promise<void> {
  console.log(`\n=== EXACT FINGERPRINT + GM GRAND SHOWDOWN (${boards} boards x ${players} seats = ${boards * players} games each) ===`);
  const exactCore: BotConfig = {
    ...BASELINE_BOT_CONFIG,
    enableDeepBeam: true,
    enableDirtyMonopoly: true,
    enableEndgameSolver: true,
    monopolyMinHaul: 3.6,
  };
  const tests: Array<{ name: string; cfg: BotConfig }> = [
    { name: 'S1: ExactFingerprint + DeepBeam ONLY', cfg: { ...BASELINE_BOT_CONFIG, enableDeepBeam: true } },
    { name: 'S2: ExactCore (DeepBeam + DirtyMono + Endgame)', cfg: exactCore },
    {
      name: 'S3: ExactCore + SevenRisk4.2 + CityGuard1.35',
      cfg: { ...exactCore, sevenRiskWeight: 4.2, cityGuardWeight: 1.35 },
    },
    {
      name: 'S4: ExactCore + MildPhase (pip3.1 + early1.2 + dev1.25 + 7risk4.4 + guard1.25)',
      cfg: {
        ...exactCore,
        pipWeight: 3.1,
        earlyPipBoost: 1.2,
        lateVpRamp: 0.12,
        devBuyWeight: 1.25,
        sevenRiskWeight: 4.4,
        cityGuardWeight: 1.25,
      },
    },
  ];

  for (const t of tests) {
    const s = await runMirroredArenaParallel(boards, players, size, t.cfg, BASELINE_BOT_CONFIG, 'showdown-v9');
    console.log(formatStats(t.name, s));
  }
}

const TUNABLE_KEYS: Array<{
  key: keyof BotConfig;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'vpWeight', min: 20, max: 54, step: 4.5 },
  { key: 'endgameVpUrgency', min: 0.4, max: 2.4, step: 0.3 },
  { key: 'pipWeight', min: 1.8, max: 4.5, step: 0.35 },
  { key: 'lateCityPipBoost', min: 0.7, max: 1.9, step: 0.2 },
  { key: 'synergyPairWeight', min: 0.3, max: 2.3, step: 0.3 },
  { key: 'harborVelocityWeight', min: 0.5, max: 2.6, step: 0.3 },
  { key: 'reachabilityWeight', min: 0.3, max: 2.2, step: 0.28 },
  { key: 'cityGuardWeight', min: 0.4, max: 2.4, step: 0.28 },
  { key: 'sevenRiskWeight', min: 2.0, max: 11.0, step: 1.2 },
  { key: 'roadRaceWeight', min: 0.4, max: 2.2, step: 0.25 },
  { key: 'armyRaceWeight', min: 0.4, max: 2.2, step: 0.25 },
  { key: 'leaderDenialWeight', min: 0.05, max: 1.4, step: 0.2 },
  { key: 'monopolyMinHaul', min: 2.5, max: 5.5, step: 0.5 },
  { key: 'incomingTradeStrictness', min: 0.65, max: 2.8, step: 0.25 },
  { key: 'devBuyWeight', min: 0.45, max: 1.4, step: 0.14 },
  { key: 'earlyPipBoost', min: 0.85, max: 1.85, step: 0.18 },
  { key: 'lateVpRamp', min: -0.15, max: 0.65, step: 0.15 },
  { key: 'setupPipWeight', min: 1.6, max: 3.2, step: 0.28 },
  { key: 'setupOwsWeight', min: 0.65, max: 1.9, step: 0.2 },
  { key: 'setupDiversityWeight', min: 0.55, max: 1.9, step: 0.22 },
  { key: 'setupPortWeight', min: 0.45, max: 1.8, step: 0.22 },
  { key: 'setupExpansionWeight', min: 0.45, max: 1.8, step: 0.22 },
];

async function runAutoTuner(
  boards: number,
  iters: number,
  playerCount: number,
  boardSize: 'standard' | 'large',
): Promise<void> {
  let champion: BotConfig = { ...DEFAULT_BOT_CONFIG };
  let champStats = await runMirroredArenaParallel(
    boards,
    playerCount,
    boardSize,
    champion,
    BASELINE_BOT_CONFIG,
    'tune-val-v3',
  );
  console.log(formatStats('INIT CHAMP vs BASE', champStats));

  const tuneRng = createRng('gm-tuner-v3');
  const screenBoards = Math.max(30, Math.floor(boards * 0.6));
  const bestObj = (s: ArenaStats) => s.winRate * 100 + s.vpDelta * 16;

  // Stage 1: Systematic single-axis & focused 2-3 axis exploration with rolling training seeds
  for (let iter = 1; iter <= iters; iter++) {
    const candidate: BotConfig = { ...champion };
    const touched: string[] = [];
    const progress = iter / iters;
    const numPerturb = progress < 0.35 ? 3 : progress < 0.7 ? 2 : 1;
    const scale = progress < 0.35 ? 1.1 : progress < 0.7 ? 0.75 : 0.45;
    const usedKeys = new Set<string>();

    for (let k = 0; k < numPerturb; k++) {
      // First pass ensures we sweep every tunable axis systematically, then random combinations
      const spec =
        iter <= TUNABLE_KEYS.length && k === 0
          ? TUNABLE_KEYS[iter - 1]
          : TUNABLE_KEYS[Math.floor(tuneRng() * TUNABLE_KEYS.length)];
      if (usedKeys.has(spec.key)) continue;
      usedKeys.add(spec.key);
      const dir = tuneRng() < 0.5 ? -1 : 1;
      const cur = candidate[spec.key] as number;
      const next = Math.max(
        spec.min,
        Math.min(spec.max, +(cur + dir * spec.step * scale).toFixed(3)),
      );
      if (next === cur) continue;
      (candidate as unknown as Record<string, number>)[spec.key] = next;
      touched.push(`${spec.key}:${cur}->${next}`);
    }
    if (touched.length === 0) continue;

    // Screen head-to-head against CURRENT CHAMPION on fresh rolling training seeds
    const vsChamp = await runMirroredArenaParallel(
      screenBoards,
      playerCount,
      boardSize,
      candidate,
      champion,
      `tune-s${iter}`,
    );

    if (vsChamp.winRate >= vsChamp.expectedWinRate + 0.02 && vsChamp.vpDelta > 0.04) {
      // Confirm on fixed validation set vs BASELINE (and verify it doesn't regress!)
      const vsBase = await runMirroredArenaParallel(
        boards,
        playerCount,
        boardSize,
        candidate,
        BASELINE_BOT_CONFIG,
        'tune-val-v3',
      );
      if (bestObj(vsBase) > bestObj(champStats) + 0.5 && vsBase.winRate >= champStats.winRate - 0.005) {
        champion = candidate;
        champStats = vsBase;
        console.log(`★ ACCEPTED iter ${iter}/${iters} (${touched.join(', ')})`);
        console.log(formatStats('NEW CHAMP vs BASE', champStats));
      } else {
        console.log(
          `· rejected iter ${iter}/${iters} on val (${(vsBase.winRate * 100).toFixed(1)}% vp=${vsBase.vpDelta >= 0 ? '+' : ''}${vsBase.vpDelta.toFixed(2)} vs champ ${(champStats.winRate * 100).toFixed(1)}%) [${touched.join(', ')}]`,
        );
      }
    } else {
      console.log(
        `· skipped iter ${iter}/${iters} vs champ (${(vsChamp.winRate * 100).toFixed(1)}%, vp=${vsChamp.vpDelta >= 0 ? '+' : ''}${vsChamp.vpDelta.toFixed(2)}) [${touched.join(', ')}]`,
      );
    }
  }

  // Final Unseen Held-Out Exam (brand-new seeds never seen during tuning!)
  console.log('\n=== HELD-OUT UNSEEN VALIDATION (100 boards = 400 mirrored 4p games) ===');
  const heldOut4p = await runMirroredArenaParallel(
    100,
    4,
    'standard',
    champion,
    BASELINE_BOT_CONFIG,
    'heldout-final-4p',
  );
  console.log(formatStats('FINAL CHAMP vs BASE (4p UNSEEN)', heldOut4p));

  console.log('\n=== HELD-OUT UNSEEN VALIDATION (40 boards = 240 mirrored 6p games) ===');
  const heldOut6p = await runMirroredArenaParallel(
    40,
    6,
    'large',
    champion,
    BASELINE_BOT_CONFIG,
    'heldout-final-6p',
  );
  console.log(formatStats('FINAL CHAMP vs BASE (6p UNSEEN)', heldOut6p));

  console.log('\n=== FINAL TUNED CHAMPION CONFIG ===');
  console.log(JSON.stringify(champion, null, 2));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string, def: string): string => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] ? args[i + 1] : def;
  };

  const boards = Number(getArg('--boards', '100'));
  const players = Number(getArg('--players', '4'));
  const size = getArg('--size', players >= 5 ? 'large' : 'standard') as 'standard' | 'large';
  const tune = args.includes('--tune');
  const ablate = args.includes('--ablate');
  const iters = Number(getArg('--iters', '18'));

  if (ablate) {
    await runAblation(boards, players, size);
  } else if (tune) {
    await runAutoTuner(boards, iters, players, size);
  } else {
    const stats = await runMirroredArenaParallel(
      boards,
      players,
      size,
      DEFAULT_BOT_CONFIG,
      BASELINE_BOT_CONFIG,
      'bench',
    );
    console.log(formatStats(`GM vs BASELINE (${players}p ${size})`, stats));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
