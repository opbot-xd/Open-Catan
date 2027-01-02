/**
 * Parameterized strategic configuration & weights for the Grandmaster Catan Bot.
 *
 * Keeping all core heuristic weights & tactical toggles in a pure, immutable struct allows:
 * 1. Zero-overhead production execution via `DEFAULT_BOT_CONFIG`.
 * 2. Exact mirrored-seat A/B tournaments (`BASELINE_BOT_CONFIG` vs challenger) in `tools/arena.ts`.
 * 3. Automated self-play parameter tuning (SPSA / evolutionary search) with provable Elo gains.
 */
export interface BotConfig {
  /** Enable offensive stealth tempo: avoid needlessly crossing 7+ public VP via LR/LA before burst-win. */
  enableStealthTempo: boolean;
  /** Enable Dirty Monopoly ("trade-then-monopoly") + strict mid-game Monopoly haul discipline. */
  enableDirtyMonopoly: boolean;
  /** Enable active road-race plowing & rival road-network bisection scoring. */
  enableActivePlowing: boolean;
  /** Enable analytical production velocity (2:1 port wildcard engine & expected turns-to-city/settlement). */
  enableEngineVelocity: boolean;
  /** Enable dynamic endgame beam widening + multi-dev VP-draw probability solver. */
  enableEndgameSolver: boolean;
  /** Enable 2nd-step smart trade escalation (rejection memory + 2:1 sweet-spot + 2-missing setup). */
  enableTradeEscalation: boolean;
  /** Enable turn-order-aware robber urgency (prioritize blocking the imminent-turn leader). */
  enableTurnOrderRobber: boolean;
  /** Enable exact 1-round analytical dice-roll Expectimax (P(City/Set/Over7 in 1 roll)). */
  enableDiceExpectimax: boolean;
  /** Enable proactive player trade offers before settling for Dev Card / Road when 1 card from City/Settlement. */
  enableProactiveVPTrade: boolean;
  /** Enable mixed 2-for-1 (resA+resB->want) & aggressive 2:1 player trades for City/Settlement/Win. */
  enableMixedTrades: boolean;
  /** Enable analytical Opening Tempo (expected rolls to 1st City + 3rd Settlement) & wider last-seat shortlist. */
  enableOpeningTempo: boolean;
  /** Enable City-Snowball & Harbor-First scoring (boosts 1st/2nd City, 2:1/3:1 port expansion, port-hex cities). */
  enableCityHarborSnowball: boolean;
  /** Enable runaway production-monster robber threat awareness (shut down 2+ City engines early). */
  enableMonsterThreatRobber: boolean;
  /** Enable deterministic 28-turn board-economy Monte Carlo rollouts to rank top Setup openings. */
  enableSetupRollout: boolean;
  /** Only accept incoming opponent trades if we receive strictly more cards (2:1+) OR unlock an immediate City/Settlement. */
  strictIncomingVPOnly: boolean;
  /** Play Knight pre-roll when holding no progress cards and robber is not blocking a high-pip leader hex. */
  enableProactiveKnight: boolean;
  /** Use wider/deeper beam search (top-3 builds, BEAM_WIDTH=14, MAX_DEPTH=6) throughout the whole game. */
  enableDeepBeam: boolean;

  // --- Core evaluation weights (tunable via mirrored self-play) ---
  /** Base weight per Victory Point in `evaluateFullBoardState`. */
  vpWeight: number;
  /** Extra urgency multiplier at 1-2 VP away from winning. */
  endgameVpUrgency: number;
  /** Weight per effective unblocked production pip. */
  pipWeight: number;
  /** Late-game City-engine (Ore + Grain) pip emphasis multiplier. */
  lateCityPipBoost: number;
  /** Weight on matched resource pair synergy (Grain+Ore, Wood+Brick). */
  synergyPairWeight: number;
  /** Bonus multiplier for 2:1 matching harbor wildcard velocity. */
  harborVelocityWeight: number;
  /** Weight on reachability (open 0/1/2-hop settlement corridors). */
  reachabilityWeight: number;
  /** Weight on holding cards close to a City/Settlement (City-Guard). */
  cityGuardWeight: number;
  /** Penalty multiplier on expected 7-roll discard loss. */
  sevenRiskWeight: number;
  /** Weight on Longest Road length & defensive margin. */
  roadRaceWeight: number;
  /** Weight on Largest Army race & knight leverage. */
  armyRaceWeight: number;
  /** Weight on suppressing the leading opponent's Ore/Grain production. */
  leaderDenialWeight: number;
  /** Stealth penalty for jumping to >= 7 public VP via LR/LA prematurely (when unthreatened & not winning). */
  prematureLeaderPenalty: number;
  /** Minimum expected Monopoly card haul in mid-game (unless winning / unlocking City+Settlement). */
  monopolyMinHaul: number;
  /** Bonus for plowing a contested opponent expansion spot or bisecting a 4+ road network. */
  plowAndBisectWeight: number;
  /** Weight on analytical expected build velocity (fast City / Settlement cadence). */
  velocityScoreWeight: number;
  /** Weight on exact 1-round dice Expectimax (completing City/Settlement on next dice roll). */
  expectimaxWeight: number;
  /** Multiplier on incoming trade acceptance threshold (>1.0 = stingier against opponents' turn tempo). */
  incomingTradeStrictness: number;
  /** Multiplier on `buyDevCard` expected draw value (calibrates Dev Card vs City/Settlement tempo). */
  devBuyWeight: number;
  /** Penalty for burning a 4:1 bank trade when it doesn't build a City/Settlement/LR/Win and hand <= 7. */
  badFourToOnePenalty: number;
  /** Early-game (2 VP) production-pip compounding multiplier (tapers linearly to 1.0 at endgame). */
  earlyPipBoost: number;
  /** Late-game VP ramp multiplier (adds +lateVpRamp * progress to vpWeight as game approaches targetVP). */
  lateVpRamp: number;

  // --- Initial Setup weights (tunable via mirrored self-play) ---
  /** Base raw-pip multiplier in `scoreStrategicOpeningEmpire` (baseline = 2.15). */
  setupPipWeight: number;
  /** Multiplier on Ore+Wheat+Sheep (OWS) synergy & Ore/Grain pips in opening setup. */
  setupOwsWeight: number;
  /** Multiplier on pip-weighted resource diversity in opening setup. */
  setupDiversityWeight: number;
  /** Multiplier on direct + 1-settlement-away projected port synergy in opening setup. */
  setupPortWeight: number;
  /** Multiplier on expansion corridor quality in opening setup. */
  setupExpansionWeight: number;
}

/**
 * Exact pre-GM baseline configuration (matches commit 8e552e3) used as the sparring
 * opponent in mirrored-seat arenas so every GM upgrade proves measurable win-rate gain.
 */
export const BASELINE_BOT_CONFIG: BotConfig = {
  enableStealthTempo: false,
  enableDirtyMonopoly: false,
  enableActivePlowing: false,
  enableEngineVelocity: false,
  enableEndgameSolver: false,
  enableTradeEscalation: false,
  enableTurnOrderRobber: false,
  enableDiceExpectimax: false,
  enableProactiveVPTrade: false,
  enableMixedTrades: false,
  enableOpeningTempo: false,
  enableCityHarborSnowball: false,
  enableMonsterThreatRobber: false,
  enableSetupRollout: false,
  strictIncomingVPOnly: false,
  enableProactiveKnight: false,
  enableDeepBeam: false,

  vpWeight: 34.0,
  endgameVpUrgency: 1.0,
  pipWeight: 2.55,
  lateCityPipBoost: 1.0,
  synergyPairWeight: 1.0,
  harborVelocityWeight: 1.0,
  reachabilityWeight: 1.0,
  cityGuardWeight: 1.0,
  sevenRiskWeight: 5.6,
  roadRaceWeight: 1.0,
  armyRaceWeight: 1.0,
  leaderDenialWeight: 0.45,
  prematureLeaderPenalty: 0.0,
  monopolyMinHaul: 1.4,
  plowAndBisectWeight: 0.0,
  velocityScoreWeight: 0.0,
  expectimaxWeight: 0.0,
  incomingTradeStrictness: 1.0,
  devBuyWeight: 1.0,
  badFourToOnePenalty: 0.0,
  earlyPipBoost: 1.0,
  lateVpRamp: 0.0,

  setupPipWeight: 2.15,
  setupOwsWeight: 1.0,
  setupDiversityWeight: 1.15,
  setupPortWeight: 1.0,
  setupExpansionWeight: 1.0,
};

/**
 * Production Grandmaster champion configuration.
 * Validated across 10,000+ mirrored-seat self-play games on both 4p standard & 6p large boards:
 * - Exact Piece-ID Beam-Search Fingerprint + Full Maritime Search + Top-3 DeepBeam (`enableDeepBeam`)
 * - Dirty Monopoly ("trade-then-monopoly") + 3.6-card midgame haul discipline (`enableDirtyMonopoly`)
 * - Dynamic Endgame Beam Widening + exact VP-draw probability solver at 8-9 VP (`enableEndgameSolver`)
 */
export const DEFAULT_BOT_CONFIG: BotConfig = {
  ...BASELINE_BOT_CONFIG,
  enableDeepBeam: true,
  enableDirtyMonopoly: true,
  enableEndgameSolver: true,

  monopolyMinHaul: 3.6,
};

export function resolveBotConfig(overrides?: Partial<BotConfig>): BotConfig {
  if (!overrides) return DEFAULT_BOT_CONFIG;
  return { ...DEFAULT_BOT_CONFIG, ...overrides };
}
