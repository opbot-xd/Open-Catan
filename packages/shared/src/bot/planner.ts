import {
  BUILDING_COSTS,
  getBoardConfig,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
} from '../board/config.js';
import {
  clientStateToRuleState,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getMaritimeRates,
  hasResources,
  sumResources,
} from '../rules/queries.js';
import { emptyResourceCounts } from '../rules/stateFactory.js';
import type {
  ClientGameState,
  GameAction,
  Resource,
  ResourceCounts,
  TradeOffer,
} from '../types.js';
import {
  analyzeOpponentStealthThreats,
  computeLongestRoadAfterEdge,
  computeOpponentThreat,
  computeProductionProfile,
  computeSelfTotalVP,
  getBestOpenSettlementTargets,
  getNeededResourcesForCost,
  getResourceNeedWeights,
  scoreCityVertex,
  scoreMidgameSettlementVertex,
  scoreRoadEdge,
} from './scoring.js';
import {
  chooseCleverTradeOffer,
  chooseDirtyMonopolyTradeOffer,
  evaluateSmartIncomingTrade,
} from './trading.js';
import { pickStrategicSetupRoad } from './setup.js';
import {
  createCardTracker,
  type CardTrackerState,
} from './tracker.js';
import {
  DEFAULT_BOT_CONFIG,
  resolveBotConfig,
  type BotConfig,
} from './weights.js';

export interface BotMemory {
  turnNumber: number;
  tradesOfferedThisTurn: number;
  boughtResourcesThisTurn: Set<Resource>;
  declinedTradeKeys: Set<string>;
  dirtyMonopolyTarget: Resource | null;
  actionsThisTurn: number;
  tracker: CardTrackerState;
  config: BotConfig;
}

export function createBotMemory(configOverrides?: Partial<BotConfig>): BotMemory {
  return {
    turnNumber: -1,
    tradesOfferedThisTurn: 0,
    boughtResourcesThisTurn: new Set<Resource>(),
    declinedTradeKeys: new Set<string>(),
    dirtyMonopolyTarget: null,
    actionsThisTurn: 0,
    tracker: createCardTracker(),
    config: resolveBotConfig(configOverrides),
  };
}

export function syncBotMemory(memory: BotMemory, turnNumber: number): void {
  if (memory.turnNumber !== turnNumber) {
    memory.turnNumber = turnNumber;
    memory.tradesOfferedThisTurn = 0;
    memory.boughtResourcesThisTurn.clear();
    memory.declinedTradeKeys.clear();
    memory.dirtyMonopolyTarget = null;
    memory.actionsThisTurn = 0;
  }
}

export type BuildGoalKind = 'city' | 'settlement' | 'road' | 'devCard';

export interface RankedGoal {
  kind: BuildGoalKind;
  cost: Partial<ResourceCounts>;
  missing: Resource[];
  priority: number;
  winsGame: boolean;
}

function getBestRoadCandidate(
  state: ClientGameState,
  botId: string,
): { edgeId: string; score: number; takesLongestRoad: boolean } | null {
  const synthState = clientStateToRuleState(state);
  const legalRoads = getLegalRoadEdges(synthState, botId);
  if (legalRoads.length === 0) return null;

  let bestEdge = legalRoads[0];
  let bestScore = -1e9;
  let bestTakesLR = false;

  for (const eId of legalRoads) {
    const s = scoreRoadEdge(state, botId, eId);
    const lr = computeLongestRoadAfterEdge(state, botId, eId);
    if (s > bestScore) {
      bestScore = s;
      bestEdge = eId;
      bestTakesLR = lr.takesLongestRoad;
    }
  }

  return { edgeId: bestEdge, score: bestScore, takesLongestRoad: bestTakesLR };
}

export function rankBuildGoals(state: ClientGameState, botId: string): RankedGoal[] {
  const self = state.self;
  if (!self) return [];
  const synthState = clientStateToRuleState(state);
  const myVP = computeSelfTotalVP(state);
  const targetVP = state.settings.targetVP;
  const vpNeeded = Math.max(0, targetVP - myVP);

  const legalCities = getLegalCityVertices(synthState, botId);
  const legalSets = getLegalSettlementVertices(synthState, botId, false);
  const bestRoad = getBestRoadCandidate(state, botId);
  const goals: RankedGoal[] = [];

  if (legalCities.length > 0) {
    const missing = getNeededResourcesForCost(self.resources, BUILDING_COSTS.city);
    const winsGame = vpNeeded <= 1;
    goals.push({
      kind: 'city',
      cost: BUILDING_COSTS.city,
      missing,
      priority: (winsGame ? 1000 : 92) - missing.length * 14,
      winsGame,
    });
  }

  if (legalSets.length > 0) {
    const missing = getNeededResourcesForCost(self.resources, BUILDING_COSTS.settlement);
    const bestSetScore = Math.max(
      ...legalSets.map((v) => scoreMidgameSettlementVertex(state, botId, v)),
    );
    const winsGame = vpNeeded <= 1;
    goals.push({
      kind: 'settlement',
      cost: BUILDING_COSTS.settlement,
      missing,
      priority: (winsGame ? 1000 : 86 + Math.min(10, bestSetScore * 0.4)) - missing.length * 14,
      winsGame,
    });
  }

  if (bestRoad && self.pieces.roads.length < PIECE_LIMITS.roads) {
    const missing = getNeededResourcesForCost(self.resources, BUILDING_COSTS.road);
    const winsGame = bestRoad.takesLongestRoad && vpNeeded <= 2;
    const needsExpansion = legalSets.length === 0 && self.pieces.settlements.length < PIECE_LIMITS.settlements;
    const basePrio = winsGame
      ? 1000
      : bestRoad.takesLongestRoad
        ? 89
        : needsExpansion
          ? 70 + Math.min(12, bestRoad.score * 0.4)
          : 44 + Math.min(14, bestRoad.score * 0.35);
    goals.push({
      kind: 'road',
      cost: BUILDING_COSTS.road,
      missing,
      priority: basePrio - missing.length * 12,
      winsGame,
    });
  }

  if (state.devDeckCount > 0) {
    const missing = getNeededResourcesForCost(self.resources, BUILDING_COSTS.devCard);
    const closeToArmy =
      state.largestArmyHolder !== botId &&
      self.playedKnights + 1 >= Math.max(3, state.largestArmyCount + 1);
    const basePrio = closeToArmy ? 74 : myVP >= targetVP - 3 ? 72 : 58;
    goals.push({
      kind: 'devCard',
      cost: BUILDING_COSTS.devCard,
      missing,
      priority: basePrio - missing.length * 13,
      winsGame: false,
    });
  }

  goals.sort((a, b) => b.priority - a.priority);
  return goals;
}

/**
 * Checks whether building a road is strategically purposeful right now
 * (avoiding wasting lumber+brick on aimless roads when saving for a settlement).
 */
export function isRoadPurposeful(state: ClientGameState, botId: string): boolean {
  const self = state.self;
  if (!self) return false;
  const synthState = clientStateToRuleState(state);
  const legalRoads = getLegalRoadEdges(synthState, botId);
  if (legalRoads.length === 0) return false;

  const bestRoad = getBestRoadCandidate(state, botId);
  if (!bestRoad) return false;

  // Always build if it takes Longest Road!
  if (bestRoad.takesLongestRoad) return true;

  // Build if hand is > 7 to avoid 7-roll discard risk
  if (sumResources(self.resources) > 7) return true;

  // Build if we have no legal settlement spot yet and have open settlement pieces to expand
  const legalSets = getLegalSettlementVertices(synthState, botId, false);
  if (legalSets.length === 0 && self.pieces.settlements.length < PIECE_LIMITS.settlements) {
    const openTargets = getBestOpenSettlementTargets(state, botId);
    if (openTargets.length > 0 && bestRoad.score >= 4) return true;
  }

  // Build if blocking an opponent's 1-road stealth Longest Road gap bridge!
  for (const oId of Object.keys(state.players)) {
    if (oId === botId) continue;
    const stealth = analyzeOpponentStealthThreats(state, oId);
    if (stealth.canStealLRIn1 && stealth.bridgeEdgeId === bestRoad.edgeId) {
      return true;
    }
  }

  // Build if contesting Longest Road (including defending against stealth 1-road gap bridges!)
  const lr = computeLongestRoadAfterEdge(state, botId, bestRoad.edgeId);
  if (lr.after > lr.before) {
    if (state.longestRoadHolder === botId) {
      if (state.longestRoadLength <= 6) return true;
      for (const oId of Object.keys(state.players)) {
        if (oId === botId) continue;
        const stealth = analyzeOpponentStealthThreats(state, oId);
        if (stealth.canStealLRIn1 || stealth.maxRoadLenIn1 >= state.longestRoadLength) {
          return true;
        }
      }
    } else if (lr.after >= Math.max(4, state.longestRoadLength - 1)) {
      return true;
    }
  }

  // Build if we have surplus lumber & brick (e.g., >= 2 of each) and decent expansion spot
  if (self.resources.lumber >= 2 && self.resources.brick >= 2 && bestRoad.score >= 5) {
    return true;
  }

  return false;
}

export function chooseSmartDiscard(
  state: ClientGameState,
  botId: string,
  requiredCount: number,
): Partial<ResourceCounts> {
  const self = state.self;
  if (!self || requiredCount <= 0) return {};

  const hand = { ...self.resources };
  const goals = rankBuildGoals(state, botId);
  const primaryGoal = goals[0];
  const secondaryGoal = goals[1];
  const profile = computeProductionProfile(state.board, self.pieces, state.robberHexId);
  const needWeights = getResourceNeedWeights(state, botId);

  // Reserve cards needed for primary (and secondary) build goals
  const reserve = emptyResourceCounts();
  if (primaryGoal) {
    for (const r of RESOURCES) {
      reserve[r] = Math.min(hand[r], primaryGoal.cost[r] ?? 0);
    }
  }
  if (secondaryGoal && sumResources(hand) - requiredCount > sumResources(reserve)) {
    for (const r of RESOURCES) {
      const want = Math.max(reserve[r], secondaryGoal.cost[r] ?? 0);
      reserve[r] = Math.min(hand[r], want);
    }
  }

  const chosen: Partial<ResourceCounts> = {};
  let remaining = requiredCount;

  while (remaining > 0) {
    // Score each available resource card for DISCARDING (higher = better to discard)
    let bestRes: Resource | null = null;
    let bestDiscardScore = -1e9;

    for (const r of RESOURCES) {
      if (hand[r] <= 0) continue;
      const isSurplusOverReserve = hand[r] > reserve[r];
      // Prefer discarding surplus cards first, then high-abundance/low-need cards
      let discardScore = isSurplusOverReserve ? 50 : 0;
      discardScore += hand[r] * 3.5; // trim duplicates first
      discardScore += profile.pipsByResource[r] * 1.4; // easy to re-earn
      discardScore -= needWeights[r] * 8.0;

      if (discardScore > bestDiscardScore) {
        bestDiscardScore = discardScore;
        bestRes = r;
      }
    }

    if (!bestRes) break;
    hand[bestRes]--;
    chosen[bestRes] = (chosen[bestRes] ?? 0) + 1;
    remaining--;
  }

  return chosen;
}

/**
 * Checks if a single legal maritime trade step brings the bot closer to
 * an immediately executable build (or trims an over-7 hand safely).
 */
export function chooseSmartMaritimeTrade(
  state: ClientGameState,
  botId: string,
  memory: BotMemory,
): Extract<GameAction, { type: 'maritimeTrade' }> | null {
  const self = state.self;
  if (!self) return null;
  if (state.phase === 'sbp' && !state.settings.sbpAllowMaritime) return null;

  const synthState = clientStateToRuleState(state);
  const rates = getMaritimeRates(synthState, botId);
  const goals = rankBuildGoals(state, botId);
  const totalCards = sumResources(self.resources);

  // 1) Try to unlock the highest-priority achievable goal via 1+ maritime trades this turn
  for (const goal of goals) {
    if (goal.missing.length === 0) continue;
    // Don't maritime-trade toward an aimless road unless it wins or is purposeful
    if (goal.kind === 'road' && !goal.winsGame && !isRoadPurposeful(state, botId)) {
      continue;
    }

    // Check how many maritime trade credits we can generate from surplus above goal.cost
    const surplusTrades: Array<{ res: Resource; rate: number; trades: number }> = [];
    let totalTradesAvailable = 0;

    for (const r of RESOURCES) {
      const keep = goal.cost[r] ?? 0;
      const surplus = self.resources[r] - keep;
      const rate = rates[r];
      if (surplus >= rate && !memory.boughtResourcesThisTurn.has(r)) {
        const count = Math.floor(surplus / rate);
        surplusTrades.push({ res: r, rate, trades: count });
        totalTradesAvailable += count;
      }
    }

    if (totalTradesAvailable >= goal.missing.length) {
      // Verify bank actually has all missing resources!
      const missingNeeded = emptyResourceCounts();
      for (const m of goal.missing) missingNeeded[m]++;
      const bankCanSupply = RESOURCES.every((r) => state.bank[r] >= missingNeeded[r]);
      if (!bankCanSupply) continue;

      // Pick the best giveResource (prefer cheapest rate, then highest surplus)
      surplusTrades.sort((a, b) => a.rate - b.rate || b.trades - a.trades);
      const give = surplusTrades[0];
      const getRes = goal.missing.find((m) => m !== give.res && state.bank[m] > 0);
      if (give && getRes) {
        return {
          type: 'maritimeTrade',
          giveResource: give.res,
          giveAmount: give.rate,
          getResource: getRes,
        };
      }
    }
  }

  // 2) Risk management: if hand > 7 cards (7-roll discard danger!), trade surplus at best rate into a needed resource
  if (totalCards > 7) {
    const needWeights = getResourceNeedWeights(state, botId);
    const topGoal = goals[0];
    const candidates = RESOURCES.filter(
      (r) => self.resources[r] >= rates[r] && !memory.boughtResourcesThisTurn.has(r),
    ).sort((a, b) => {
      const aKeep = topGoal?.cost[a] ?? 0;
      const bKeep = topGoal?.cost[b] ?? 0;
      const aSurplus = self.resources[a] - aKeep;
      const bSurplus = self.resources[b] - bKeep;
      return rates[a] - rates[b] || bSurplus - aSurplus;
    });

    if (candidates.length > 0) {
      const giveRes = candidates[0];
      const desiredOrder = RESOURCES.filter((r) => r !== giveRes && state.bank[r] > 0).sort((a, b) => {
        const aMissing = topGoal ? Math.max(0, (topGoal.cost[a] ?? 0) - self.resources[a]) : 0;
        const bMissing = topGoal ? Math.max(0, (topGoal.cost[b] ?? 0) - self.resources[b]) : 0;
        if (aMissing !== bMissing) return bMissing - aMissing;
        return needWeights[b] - needWeights[a];
      });
      if (desiredOrder.length > 0) {
        return {
          type: 'maritimeTrade',
          giveResource: giveRes,
          giveAmount: rates[giveRes],
          getResource: desiredOrder[0],
        };
      }
    }
  }

  return null;
}

/**
 * Estimates opponents' holdings of each resource using public bank counts
 * (zero hidden-info cheating: bank stock is visible to every player!).
 */
export function chooseSmartMonopolyResource(
  state: ClientGameState,
  botId: string,
): { resource: Resource; estimatedGain: number } | null {
  const self = state.self;
  if (!self) return null;

  const bankInit = getBoardConfig(state.settings.boardSize).bankInitialCount;
  const totalOppCards = Object.values(state.players)
    .filter((p) => p.id !== botId)
    .reduce((sum, p) => sum + p.resourceCount, 0);
  if (totalOppCards <= 0) return null;

  const goals = rankBuildGoals(state, botId);
  const needWeights = getResourceNeedWeights(state, botId);
  const myVP = computeSelfTotalVP(state);

  let bestRes: Resource | null = null;
  let bestScore = -1;
  let bestGain = 0;

  for (const r of RESOURCES) {
    const outOfBank = Math.max(0, bankInit - state.bank[r] - self.resources[r]);
    const estimatedGain = Math.min(outOfBank, totalOppCards);
    if (estimatedGain <= 0) continue;

    // Bonus if gaining these cards immediately unlocks a top build or win!
    let unlockBonus = 0;
    const simHand: ResourceCounts = { ...self.resources, [r]: self.resources[r] + estimatedGain };
    for (const g of goals) {
      if (g.missing.length > 0 && hasResources(simHand, g.cost)) {
        unlockBonus = Math.max(unlockBonus, g.winsGame ? 50 : g.kind === 'city' || g.kind === 'settlement' ? 8 : 3);
      }
    }

    const score = estimatedGain * (1.2 + needWeights[r] * 0.6) + unlockBonus;
    if (score > bestScore) {
      bestScore = score;
      bestRes = r;
      bestGain = estimatedGain;
    }
  }

  if (!bestRes) return null;

  // Decide if Monopoly is worth firing right now vs saving for a bigger haul
  const simHand: ResourceCounts = { ...self.resources, [bestRes]: self.resources[bestRes] + bestGain };
  const unlocksBigBuild = goals.some(
    (g) =>
      g.missing.length > 0 &&
      (g.winsGame || g.kind === 'city' || g.kind === 'settlement') &&
      hasResources(simHand, g.cost),
  );
  const lateGame = myVP >= state.settings.targetVP - 2;

  if (bestGain >= 3 || (bestGain >= 2 && (unlocksBigBuild || lateGame)) || (bestGain >= 1 && goals.some((g) => g.winsGame && hasResources(simHand, g.cost)))) {
    return { resource: bestRes, estimatedGain: bestGain };
  }

  return null;
}

export function chooseSmartYearOfPlenty(
  state: ClientGameState,
  botId: string,
): [Resource, Resource] | null {
  const self = state.self;
  if (!self) return null;

  const avail = RESOURCES.filter((r) => state.bank[r] > 0);
  if (avail.length === 0) return null;

  const goals = rankBuildGoals(state, botId);
  const needWeights = getResourceNeedWeights(state, botId);

  // Enumerate all legal pairs [r1, r2] respecting bank stock
  const pairs: Array<[Resource, Resource]> = [];
  for (let i = 0; i < avail.length; i++) {
    const r1 = avail[i];
    for (let j = i; j < avail.length; j++) {
      const r2 = avail[j];
      if (r1 === r2 && state.bank[r1] < 2) continue;
      pairs.push([r1, r2]);
    }
  }
  if (pairs.length === 0) {
    // Only 1 card left in entire bank
    return [avail[0], avail[0]];
  }

  let bestPair: [Resource, Resource] | null = null;
  let bestScore = -1e9;

  for (const [r1, r2] of pairs) {
    const simHand: ResourceCounts = { ...self.resources };
    simHand[r1]++;
    simHand[r2]++;

    let score = needWeights[r1] + needWeights[r2];
    for (const g of goals) {
      if (g.missing.length > 0 && g.missing.length <= 2 && hasResources(simHand, g.cost)) {
        score = Math.max(score, g.winsGame ? 500 : g.priority + 30);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPair = [r1, r2];
    }
  }

  // Only fire Year of Plenty if it unlocks a build right now (or we have 6+ VP and want momentum)
  if (!bestPair) return null;
  const simBest: ResourceCounts = { ...self.resources };
  simBest[bestPair[0]]++;
  simBest[bestPair[1]]++;
  const unlocksBuild = goals.some(
    (g) => g.missing.length > 0 && hasResources(simBest, g.cost) && (g.kind !== 'road' || g.winsGame || isRoadPurposeful(state, botId)),
  );
  if (unlocksBuild || computeSelfTotalVP(state) >= state.settings.targetVP - 3) {
    return bestPair;
  }

  return null;
}

export function shouldAcceptIncomingTrade(
  state: ClientGameState,
  botId: string,
  offer: TradeOffer,
  tracker?: CardTrackerState,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): boolean {
  return evaluateSmartIncomingTrade(state, botId, offer, tracker, config);
}

export function chooseSmartTradeOffer(
  state: ClientGameState,
  botId: string,
  memory: BotMemory,
  vpGoalsOnly = false,
): Extract<GameAction, { type: 'offerTrade' }> | null {
  return chooseCleverTradeOffer(
    state,
    botId,
    memory.tracker,
    memory.tradesOfferedThisTurn,
    rankBuildGoals(state, botId),
    isRoadPurposeful(state, botId),
    memory.config,
    memory.declinedTradeKeys,
    vpGoalsOnly,
  );
}

export function chooseSmartDirtyMonopolyOffer(
  state: ClientGameState,
  botId: string,
  memory: BotMemory,
): { offer: Extract<GameAction, { type: 'offerTrade' }>; targetResource: Resource } | null {
  if (!memory.config.enableDirtyMonopoly) return null;
  return chooseDirtyMonopolyTradeOffer(
    state,
    botId,
    memory.tracker,
    memory.tradesOfferedThisTurn,
    memory.config,
  );
}

export function shouldPlayPreRollKnight(
  state: ClientGameState,
  botId: string,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): boolean {
  const self = state.self;
  if (!self || self.playedDevThisTurn) return false;
  const hasKnight = self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < state.turnNumber);
  if (!hasKnight) return false;

  // 1) Robber blocks >= 3 effective pips of our production (city counts 2x!) — clear before rolling!
  //    (Skip wasting pre-roll knight on tiny 1-2 pip hexes so we preserve 1-dev/turn flexibility)
  let blockedPips = 0;
  const robberHex = state.board.hexes[state.robberHexId];
  if (robberHex && robberHex.numberToken) {
    const pips = PIPS_BY_NUMBER[robberHex.numberToken] ?? 0;
    const mySetts = new Set(self.pieces.settlements);
    const myCities = new Set(self.pieces.cities);
    for (const v of state.board.hexToVertices[state.robberHexId] ?? []) {
      if (myCities.has(v)) blockedPips += pips * 2;
      else if (mySetts.has(v)) blockedPips += pips;
    }
  }
  if (blockedPips >= 3) return true;

  // 2) Immediately claims Largest Army (+2 VP) — strong pre-roll play!
  //    With Offensive Stealth Tempo: if claiming Army pushes PUBLIC VP from <7 to >=7 without winning
  //    and NO rival is contesting Army right now, hold the 3rd Knight to dodge table embargo & robber focus!
  const wouldTakeArmy =
    state.largestArmyHolder !== botId &&
    self.playedKnights + 1 >= Math.max(3, state.largestArmyCount + 1);
  if (wouldTakeArmy) {
    if (config.enableStealthTempo) {
      const myTotalVP = computeSelfTotalVP(state);
      const hiddenVP = self.devCards.filter((c) => c.type === 'vp').length;
      const myPublicVP = myTotalVP - hiddenVP;
      const winsWithArmy = myTotalVP + 2 >= state.settings.targetVP;
      const maxOppKnights = Math.max(
        0,
        ...Object.values(state.players)
          .filter((p) => p.id !== botId)
          .map((p) => p.playedKnights),
      );
      const armyContested =
        state.largestArmyHolder !== null || maxOppKnights >= self.playedKnights;
      const pushesIntoAlarmEarly =
        !winsWithArmy &&
        myTotalVP + 2 < state.settings.targetVP - 1 &&
        myPublicVP < 7 &&
        myPublicVP + 2 >= 7 &&
        !armyContested;
      if (pushesIntoAlarmEarly) {
        return false;
      }
    }
    return true;
  }

  // 3) Proactive Pre-Roll Knight: if holding a playable Knight (and no other playable progress card)
  //    and we're racing for Largest Army or robber isn't already locking down a leader's 4-5 pip hex,
  //    slam Knight pre-roll to steal & block BEFORE our dice roll!
  if (config.enableProactiveKnight) {
    const hasProgress = self.devCards.some(
      (c) =>
        c.type !== 'knight' &&
        c.type !== 'vp' &&
        c.boughtTurn < state.turnNumber,
    );
    if (!hasProgress) {
      const myKnights = self.playedKnights;
      const playableKnights = self.devCards.filter(
        (c) => c.type === 'knight' && c.boughtTurn < state.turnNumber,
      ).length;
      if (playableKnights >= 2 || (state.largestArmyHolder !== botId && myKnights + playableKnights >= 3)) {
        // Check if robber is NOT already sitting on an opponent's 4-5 pip hex
        const rHex = state.board.hexes[state.robberHexId];
        const rPips = rHex?.numberToken ? (PIPS_BY_NUMBER[rHex.numberToken] ?? 0) : 0;
        if (rPips < 4) return true;
      }
    }
  }

  return false;
}

export function shouldPlayMainPhaseKnight(state: ClientGameState, botId: string): boolean {
  const self = state.self;
  if (!self || self.playedDevThisTurn) return false;
  const hasKnight = self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < state.turnNumber);
  if (!hasKnight) return false;

  const myVP = computeSelfTotalVP(state);
  const targetVP = state.settings.targetVP;
  const wouldTakeArmy =
    state.largestArmyHolder !== botId &&
    self.playedKnights + 1 >= Math.max(3, state.largestArmyCount + 1);

  if (wouldTakeArmy) return true;

  // Play to defend Largest Army or attack a dangerous leader
  const leaderThreat = Math.max(
    0,
    ...Object.keys(state.players)
      .filter((id) => id !== botId)
      .map((id) => computeOpponentThreat(state, id, botId)),
  );
  if (leaderThreat >= 22) return true;
  if (myVP >= targetVP - 3) return true;

  // Play if holding >= 2 knights to keep pressure & steal cards
  const playableKnights = self.devCards.filter(
    (c) => c.type === 'knight' && c.boughtTurn < state.turnNumber,
  ).length;
  return playableKnights >= 2;
}

export function pickBestCityVertex(state: ClientGameState, botId: string): string | null {
  const synthState = clientStateToRuleState(state);
  const legal = getLegalCityVertices(synthState, botId);
  if (legal.length === 0) return null;

  let best = legal[0];
  let bestScore = -1e9;
  for (const v of legal) {
    const s = scoreCityVertex(state, botId, v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

export function pickBestSettlementVertex(state: ClientGameState, botId: string): string | null {
  const synthState = clientStateToRuleState(state);
  const legal = getLegalSettlementVertices(synthState, botId, false);
  if (legal.length === 0) return null;

  let best = legal[0];
  let bestScore = -1e9;
  for (const v of legal) {
    const s = scoreMidgameSettlementVertex(state, botId, v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

export function pickBestRoadEdge(
  state: ClientGameState,
  botId: string,
  mustTouchVertexId?: string | null,
): string | null {
  if (state.phase === 'setup' && mustTouchVertexId) {
    return pickStrategicSetupRoad(state, botId, mustTouchVertexId);
  }
  const synthState = clientStateToRuleState(state);
  const legal = getLegalRoadEdges(synthState, botId, mustTouchVertexId);
  if (legal.length === 0) return null;

  let best = legal[0];
  let bestScore = -1e9;
  for (const e of legal) {
    const s = scoreRoadEdge(state, botId, e, mustTouchVertexId);
    if (s > bestScore) {
      bestScore = s;
      best = e;
    }
  }
  return best;
}
