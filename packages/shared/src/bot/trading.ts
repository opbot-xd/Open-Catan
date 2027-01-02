import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  RESOURCES,
} from '../board/config.js';
import {
  clientStateToRuleState,
  getLegalCityVertices,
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
  computeProductionProfile,
  computePublicVPFromClient,
  computeSelfTotalVP,
  getNeededResourcesForCost,
  getResourceNeedWeights,
} from './scoring.js';
import { evaluateFullBoardState } from './search.js';
import {
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getOpponentUrgentNeeds,
  getProbOpponentHasResource,
  type CardTrackerState,
} from './tracker.js';
import { DEFAULT_BOT_CONFIG, type BotConfig } from './weights.js';

/** Hard VP threshold at or above which bots strictly refuse to trade with an opponent. */
export const STRICT_TRADE_EMBARGO_VP = 7;

/**
 * Returns true if `opponentId` is at 7+ effective VP (public + estimated hidden VP cards
 * + latent 1-road Longest Road / 1-knight Largest Army stealth snipes),
 * or within 1 VP of winning on lower targetVP settings.
 */
export function isOpponentUnderTradeEmbargo(
  state: ClientGameState,
  opponentId: string,
  tracker?: CardTrackerState,
): boolean {
  const pubVP = computePublicVPFromClient(state, opponentId);
  if (pubVP >= STRICT_TRADE_EMBARGO_VP) return true;
  if (pubVP >= state.settings.targetVP - 1) return true;

  const estHidden = tracker ? estimateOpponentHiddenVP(tracker, state, opponentId) : 0;
  const stealth = analyzeOpponentStealthThreats(state, opponentId, tracker);
  const effectiveVP = pubVP + estHidden + stealth.latentAwardVP;
  if (effectiveVP >= STRICT_TRADE_EMBARGO_VP) return true;
  if (effectiveVP >= state.settings.targetVP - 1) return true;
  return false;
}

/**
 * Computes how many turns of opponent dice rolls will pass before `botId` acts again.
 */
function turnsUntilMyNextTurn(state: ClientGameState, botId: string): number {
  const n = state.turnOrder.length;
  if (n <= 1) return 0;
  const myIdx = state.turnOrder.indexOf(botId);
  if (myIdx === -1) return n - 1;
  return (myIdx - state.turnIndex + n) % n;
}

/**
 * Returns true if `botId` can execute an equally good or better conversion directly
 * with the bank/harbors (so trading with an opponent only hands them free value!).
 */
function isDominatedByOwnHarborTrade(
  state: ClientGameState,
  botId: string,
  botPays: Partial<ResourceCounts>,
  botReceives: Partial<ResourceCounts>,
): boolean {
  const synth = clientStateToRuleState(state);
  const rates = getMaritimeRates(synth, botId);

  let receiveTotal = 0;
  for (const r of RESOURCES) {
    const rec = botReceives[r] ?? 0;
    if (rec > state.bank[r]) return false; // bank can't fulfill it
    receiveTotal += rec;
  }
  if (receiveTotal <= 0) return false;

  // How many cards could we buy from the bank using ONLY the resources in `botPays`?
  let bankCredits = 0;
  for (const r of RESOURCES) {
    const pay = botPays[r] ?? 0;
    if (pay > 0) {
      bankCredits += Math.floor(pay / rates[r]);
    }
  }
  return bankCredits >= receiveTotal;
}

/**
 * Estimates how much the opponent gains from receiving `oppReceives` and giving `oppGives`,
 * AND whether this trade likely lets them jump in VP right now (e.g. City / Settlement / Longest Road).
 */
function analyzeOpponentTradeBenefit(
  state: ClientGameState,
  oppId: string,
  oppGives: Partial<ResourceCounts>,
  oppReceives: Partial<ResourceCounts>,
  tracker?: CardTrackerState,
): { oppGain: number; likelyVPJump: number } {
  const opp = state.players[oppId];
  if (!opp) return { oppGain: 0, likelyVPJump: 0 };

  const oppProfile = computeProductionProfile(state.board, opp.pieces, state.robberHexId);
  const oppNeeds = tracker ? getOpponentUrgentNeeds(tracker, state, oppId) : emptyResourceCounts();

  // Base resource value from opponent's perspective (scarce resources worth more to them)
  let oppGain = 0;
  for (const r of RESOURCES) {
    const rec = oppReceives[r] ?? 0;
    const giv = oppGives[r] ?? 0;
    const scarcity = oppProfile.pipsByResource[r] === 0 ? 1.55 : oppProfile.pipsByResource[r] <= 3 ? 1.2 : 0.85;
    oppGain += rec * (2.6 * scarcity + oppNeeds[r] * 1.35);
    oppGain -= giv * (1.8 * scarcity);
  }

  let likelyVPJump = 0;
  const belief = tracker?.beliefs[oppId];
  if (belief) {
    const before = belief.expected;
    const after: ResourceCounts = { ...before };
    for (const r of RESOURCES) {
      after[r] = Math.max(0, after[r] - (oppGives[r] ?? 0) + (oppReceives[r] ?? 0));
    }

    // Check if the trade unlocks a City for the opponent right now!
    const canBuildCity = opp.pieces.settlements.length > 0 && opp.pieces.cities.length < PIECE_LIMITS.cities;
    if (canBuildCity) {
      const hadCity = before.ore >= 2.75 && before.grain >= 1.75;
      const nowCity = after.ore >= 2.75 && after.grain >= 1.75;
      if (!hadCity && nowCity) {
        oppGain += 10.5;
        likelyVPJump = Math.max(likelyVPJump, 1);
      }
    }

    // Check if the trade unlocks a Settlement for the opponent right now!
    const canBuildSet = opp.pieces.settlements.length < PIECE_LIMITS.settlements;
    if (canBuildSet) {
      const hadSet =
        before.lumber >= 0.85 && before.brick >= 0.85 && before.wool >= 0.85 && before.grain >= 0.85;
      const nowSet =
        after.lumber >= 0.85 && after.brick >= 0.85 && after.wool >= 0.85 && after.grain >= 0.85;
      if (!hadSet && nowSet) {
        oppGain += 9.0;
        likelyVPJump = Math.max(likelyVPJump, 1);
      }
    }

    // Check if the trade unlocks a Road when opponent can steal Longest Road (including 1-road gap bridges!)
    const oppStealth = analyzeOpponentStealthThreats(state, oppId, tracker);
    if (oppStealth.canStealLRIn1) {
      const hadRoad = before.lumber >= 0.85 && before.brick >= 0.85;
      const nowRoad = after.lumber >= 0.85 && after.brick >= 0.85;
      if (!hadRoad && nowRoad) {
        oppGain += oppStealth.isGapBridge ? 18.0 : 14.0;
        likelyVPJump = Math.max(likelyVPJump, 2);
      } else if ((oppReceives.lumber ?? 0) > 0 || (oppReceives.brick ?? 0) > 0) {
        oppGain += 8.5;
        likelyVPJump = Math.max(likelyVPJump, 2);
      }
    } else if (state.longestRoadHolder !== oppId && opp.pieces.roads.length >= 4) {
      const hadRoad = before.lumber >= 0.85 && before.brick >= 0.85;
      const nowRoad = after.lumber >= 0.85 && after.brick >= 0.85;
      if (!hadRoad && nowRoad) {
        oppGain += 6.0;
        likelyVPJump = Math.max(likelyVPJump, 2);
      }
    }

    // Check if the trade unlocks a Dev Card for the opponent
    if (state.devDeckCount > 0) {
      const hadDev = before.ore >= 0.85 && before.wool >= 0.85 && before.grain >= 0.85;
      const nowDev = after.ore >= 0.85 && after.wool >= 0.85 && after.grain >= 0.85;
      if (!hadDev && nowDev) {
        oppGain += 4.0;
      }
    }
  } else {
    // Even without tracker history, check for stealth LR bridge Wood/Brick snipes or Ore/Grain city tempo!
    const oppStealth = analyzeOpponentStealthThreats(state, oppId);
    if (oppStealth.canStealLRIn1 && ((oppReceives.lumber ?? 0) > 0 || (oppReceives.brick ?? 0) > 0)) {
      oppGain += 14.0;
      likelyVPJump = Math.max(likelyVPJump, 2);
    }
    if ((oppReceives.ore ?? 0) > 0 || (oppReceives.grain ?? 0) > 0) {
      oppGain += 2.2;
      if (opp.resourceCount >= 4) likelyVPJump = Math.max(likelyVPJump, 1);
    }
  }

  return { oppGain: Math.max(0, oppGain), likelyVPJump };
}

/**
 * Checks whether a hand newly unlocks an immediately buildable City or Settlement for `botId`.
 */
function unlocksImmediateVPBuild(
  state: ClientGameState,
  botId: string,
  beforeHand: ResourceCounts,
  afterHand: ResourceCounts,
): boolean {
  const synth = clientStateToRuleState(state);
  const hasLegalCity = getLegalCityVertices(synth, botId).length > 0;
  if (
    hasLegalCity &&
    !hasResources(beforeHand, BUILDING_COSTS.city) &&
    hasResources(afterHand, BUILDING_COSTS.city)
  ) {
    return true;
  }

  const hasLegalSet = getLegalSettlementVertices(synth, botId, false).length > 0;
  if (
    hasLegalSet &&
    !hasResources(beforeHand, BUILDING_COSTS.settlement) &&
    hasResources(afterHand, BUILDING_COSTS.settlement)
  ) {
    return true;
  }
  return false;
}

/**
 * Clever, ruthless incoming trade evaluator:
 * 1. STRICTLY declines ANY trade from any player at >= 7 VP (public or estimated with hidden VPs).
 * 2. Declines trades dominated by the bot's own bank/harbor rates (never give free value to rivals).
 * 3. Blocks trades that let a 5–6 VP proposer immediately jump to >= 7 VP via City/Settlement/Longest Road.
 * 4. Evaluates full board-state delta with waiting-turn 7-roll discard risk, scarcity protection,
 *    and VP-scaled relative-advantage asymmetry!
 */
export function evaluateSmartIncomingTrade(
  state: ClientGameState,
  botId: string,
  offer: TradeOffer,
  tracker?: CardTrackerState,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): boolean {
  const self = state.self;
  if (!self) return false;
  if (!hasResources(self.resources, offer.get)) return false;

  // 1. HARD EMBARGO: Strictly never accept from anyone on 7+ VP (public or estimated)!
  if (isOpponentUnderTradeEmbargo(state, offer.fromPlayerId, tracker)) {
    return false;
  }

  // 2. Harbor Dominance: never pay an opponent what we can already pay the bank directly!
  if (isDominatedByOwnHarborTrade(state, botId, offer.get, offer.give)) {
    return false;
  }

  const proposerPubVP = computePublicVPFromClient(state, offer.fromPlayerId);
  const proposerEstVP =
    proposerPubVP + (tracker ? estimateOpponentHiddenVP(tracker, state, offer.fromPlayerId) : 0);

  // 3. Analyze opponent's immediate gain & VP jump risk
  const oppStealth = analyzeOpponentStealthThreats(state, offer.fromPlayerId, tracker);
  // 4-VP Award-Steal Guard: NEVER hand Wood or Brick to an opponent who can immediately steal
  // OUR Longest Road (-2 VP for us, +2 VP for them = 4 VP swing!)
  if (
    state.longestRoadHolder === botId &&
    oppStealth.canStealLRIn1 &&
    ((offer.get.lumber ?? 0) > 0 || (offer.get.brick ?? 0) > 0)
  ) {
    return false;
  }

  const { oppGain, likelyVPJump } = analyzeOpponentTradeBenefit(
    state,
    offer.fromPlayerId,
    offer.give,
    offer.get,
    tracker,
  );

  // Never let a 5–6 VP opponent jump straight into 7+ VP on their own turn!
  if (proposerEstVP + likelyVPJump >= STRICT_TRADE_EMBARGO_VP) {
    return false;
  }

  // 4. Evaluate bot's own full-state utility delta (before vs after)
  const beforeHand: ResourceCounts = { ...self.resources };
  const afterHand: ResourceCounts = { ...self.resources };
  for (const r of RESOURCES) {
    afterHand[r] += (offer.give[r] ?? 0) - (offer.get[r] ?? 0);
  }

  const baseSim = clientStateToRuleState(state);
  const simBefore = {
    ...baseSim,
    players: { ...baseSim.players, [botId]: { ...baseSim.players[botId], resources: beforeHand } },
  };
  const simAfter = {
    ...baseSim,
    players: { ...baseSim.players, [botId]: { ...baseSim.players[botId], resources: afterHand } },
  };

  const beforeScore = evaluateFullBoardState(simBefore, botId, tracker, {
    ignoreSevenRisk: true,
    originalState: state,
    config,
  });
  const afterScore = evaluateFullBoardState(simAfter, botId, tracker, {
    ignoreSevenRisk: true,
    originalState: state,
    config,
  });

  let myGain = afterScore - beforeScore;

  // 5. Waiting-turn 7-roll discard risk: opponent spends immediately, we must carry cards until our turn!
  const waitTurns = turnsUntilMyNextTurn(state, botId);
  const probSeven = waitTurns > 0 ? 1 - Math.pow(5 / 6, waitTurns) : 0;
  const beforeCount = sumResources(beforeHand);
  const afterCount = sumResources(afterHand);
  const beforeSevenPenalty = beforeCount > 7 ? probSeven * Math.floor(beforeCount / 2) * 5.0 : 0;
  const afterSevenPenalty = afterCount > 7 ? probSeven * Math.floor(afterCount / 2) * 5.0 : 0;
  myGain += beforeSevenPenalty - afterSevenPenalty;

  // Extra caution if accepting pushes us from safe (<=7) into discard danger (>=8)
  if (beforeCount <= 7 && afterCount > 7 && waitTurns > 0) {
    myGain -= 2.5;
  }

  const unlocksBigBuild = unlocksImmediateVPBuild(state, botId, beforeHand, afterHand);
  const giveTotal = sumResources(offer.give); // cards bot receives
  const getTotal = sumResources(offer.get); // cards bot pays

  // 6. Scarcity Protection: don't trade away zero-production scarce Ore/Grain 1:1 for common cards
  //    unless it unlocks our own immediate City/Settlement!
  if (!unlocksBigBuild && giveTotal <= getTotal) {
    const myProfile = computeProductionProfile(state.board, self.pieces, state.robberHexId);
    const givingZeroProdScarce = (['ore', 'grain'] as const).some(
      (r) => (offer.get[r] ?? 0) > 0 && myProfile.pipsByResource[r] === 0,
    );
    const receivingAbundant = RESOURCES.every(
      (r) => (offer.give[r] ?? 0) === 0 || myProfile.pipsByResource[r] >= 5,
    );
    if (givingZeroProdScarce && receivingAbundant) {
      return false;
    }
  }

  if (myGain <= 0.5) return false;

  // Grandmaster Anti-Opponent-Tempo Rule: never accept a 1:1 trade on an opponent's turn
  // (handing them zero-risk immediate spending tempo) unless it unlocks our own City/Settlement
  // OR they pay us 2:1+!
  if (config.strictIncomingVPOnly && !unlocksBigBuild && giveTotal <= getTotal) {
    return false;
  }

  // 7. VP-Scaled Relative Advantage Gate (tougher negotiations as opponent approaches 7 VP!)
  const strict = config.incomingTradeStrictness;
  if (proposerEstVP >= 6) {
    // At 6 VP: only accept if we get an overwhelming edge (unlocks our City/Settlement or 2:1+)
    return (
      (unlocksBigBuild || giveTotal >= getTotal + 1) &&
      myGain >= Math.max(5.0 * strict, oppGain * 1.5 * strict)
    );
  }

  if (proposerEstVP >= 4) {
    // Mid-game (4–5 VP): require clear personal advantage over opponent's gain
    if (unlocksBigBuild && myGain >= Math.max(2.5, oppGain * 0.85 * strict)) return true;
    if (giveTotal > getTotal && myGain >= Math.max(2.2, oppGain * 0.9 * strict)) return true;
    return myGain >= Math.max(3.2 * strict, oppGain * 1.15 * strict);
  }

  // Early game (<= 3 VP): welcome sharp mutually beneficial trades that accelerate our engine
  if (unlocksBigBuild && myGain >= 1.5) return true;
  if (giveTotal > getTotal && myGain >= 1.2) return true;
  return myGain >= Math.max(1.8 * strict, oppGain * 0.78 * strict);
}

/**
 * Generates a laser-targeted, mutually attractive outgoing trade offer:
 * 1. Strictly excludes all opponents at >= 7 VP (public or estimated).
 * 2. Never offers a rate equal to or worse than the bot's own bank/harbor rate.
 * 3. Uses `CardTracker` to target ONLY opponents likely to hold `wantRes`, preferring
 *    surplus `giveRes` that those opponents actually lack/want (maximizing acceptance!).
 * 4. Avoids feeding a 6 VP opponent their exact build card unless the bot wins THIS turn.
 */
export function formatTradeOfferKey(
  give: Partial<ResourceCounts>,
  get: Partial<ResourceCounts>,
): string {
  const g1 = RESOURCES.filter((r) => (give[r] ?? 0) > 0)
    .map((r) => `${r}:${give[r]}`)
    .join(',');
  const g2 = RESOURCES.filter((r) => (get[r] ?? 0) > 0)
    .map((r) => `${r}:${get[r]}`)
    .join(',');
  return `${g1}->${g2}`;
}

/**
 * Grandmaster "Dirty Monopoly" ("Trade-Then-Monopoly") bait generator:
 * When holding a playable Monopoly card, offers to trade away a resource `R` we hold
 * (ideally one opponents already hold or desperately want) in exchange for a card we need,
 * knowing we will immediately slam Monopoly on `R` on this exact turn to reclaim every card!
 */
export function chooseDirtyMonopolyTradeOffer(
  state: ClientGameState,
  botId: string,
  tracker: CardTrackerState,
  tradesOfferedThisTurn: number,
  config: BotConfig = DEFAULT_BOT_CONFIG,
): { offer: Extract<GameAction, { type: 'offerTrade' }>; targetResource: Resource } | null {
  const self = state.self;
  if (!self || state.phase !== 'main' || self.playedDevThisTurn) return null;
  if (!config.enableDirtyMonopoly || tradesOfferedThisTurn >= 1) return null;
  if (state.tradeOffers.some((o) => o.fromPlayerId === botId)) return null;

  const hasPlayableMonopoly = self.devCards.some(
    (c) => c.type === 'monopoly' && c.boughtTurn < state.turnNumber,
  );
  if (!hasPlayableMonopoly) return null;

  const eligibleOpponents = Object.values(state.players).filter(
    (p) =>
      p.id !== botId &&
      p.connected &&
      p.resourceCount > 0 &&
      !isOpponentUnderTradeEmbargo(state, p.id, tracker),
  );
  if (eligibleOpponents.length === 0) return null;

  const needWeights = getResourceNeedWeights(state, botId);
  const myVP = computeSelfTotalVP(state);

  let bestResult: {
    offer: Extract<GameAction, { type: 'offerTrade' }>;
    targetResource: Resource;
  } | null = null;
  let bestScore = -1e9;

  for (const baitRes of RESOURCES) {
    const myHave = self.resources[baitRes];
    if (myHave <= 0) continue;

    // Total cards of `baitRes` currently held by opponents
    let oppExistingBait = 0;
    for (const p of Object.values(state.players)) {
      if (p.id === botId) continue;
      oppExistingBait += getExpectedOpponentResource(tracker, p.id, baitRes);
    }

    // Only execute Dirty Monopoly if combined haul (what opponents hold + what we dump & take back) is huge!
    const giveCount = myHave >= 2 ? 2 : 1;
    const totalExpectedHaul = oppExistingBait + giveCount;
    const minNeeded = myVP >= state.settings.targetVP - 2 ? 2.5 : Math.max(3.5, config.monopolyMinHaul);
    if (totalExpectedHaul < minNeeded) continue;

    for (const wantRes of RESOURCES) {
      if (wantRes === baitRes) continue;
      const holders = eligibleOpponents.filter((p) => {
        const b = tracker.beliefs[p.id];
        if (b && b.max[wantRes] <= 0) return false;
        return getProbOpponentHasResource(tracker, p.id, wantRes) >= 0.35;
      });
      if (holders.length === 0) continue;

      // Score: high-value card we get for free + huge Monopoly sweep right after!
      const maxProb = Math.max(...holders.map((h) => getProbOpponentHasResource(tracker, h.id, wantRes)));
      const score = totalExpectedHaul * 2.2 + needWeights[wantRes] * 3.0 + maxProb * 4.0 + giveCount * 1.5;
      if (score > bestScore) {
        bestScore = score;
        const recipientIds = holders.map((h) => h.id);
        bestResult = {
          targetResource: baitRes,
          offer: {
            type: 'offerTrade',
            toPlayerIds:
              recipientIds.length === Object.keys(state.players).length - 1 ? null : recipientIds,
            give: { [baitRes]: giveCount },
            get: { [wantRes]: 1 },
          },
        };
      }
    }
  }

  return bestResult;
}

/**
 * Generates a laser-targeted, mutually attractive outgoing trade offer:
 * 1. Strictly excludes all opponents at >= 7 VP (public or estimated).
 * 2. Never offers a rate equal to or worse than the bot's own bank/harbor rate.
 * 3. Uses `CardTracker` to target ONLY opponents likely to hold `wantRes`, preferring
 *    surplus `giveRes` that those opponents actually lack/want (maximizing acceptance!).
 * 4. Avoids feeding a 6 VP opponent their exact build card unless the bot wins THIS turn.
 * 5. With `enableTradeEscalation`: supports a 2nd escalated offer (new surplus or 2:1 sweet-spot)
 *    while skipping any already-declined offer keys this turn.
 */
export function chooseCleverTradeOffer(
  state: ClientGameState,
  botId: string,
  tracker: CardTrackerState,
  tradesOfferedThisTurn: number,
  rankedGoals: ReadonlyArray<{
    kind: 'city' | 'settlement' | 'road' | 'devCard';
    cost: Partial<ResourceCounts>;
    missing: Resource[];
    priority: number;
    winsGame: boolean;
  }>,
  isRoadUseful: boolean,
  config: BotConfig = DEFAULT_BOT_CONFIG,
  declinedTradeKeys?: ReadonlySet<string>,
  vpGoalsOnly = false,
): Extract<GameAction, { type: 'offerTrade' }> | null {
  const self = state.self;
  if (!self || state.phase !== 'main') return null;
  const maxOffers = config.enableTradeEscalation ? 2 : 1;
  if (tradesOfferedThisTurn >= maxOffers) return null;
  if (state.tradeOffers.some((o) => o.fromPlayerId === botId)) return null;

  const synth = clientStateToRuleState(state);
  const myRates = getMaritimeRates(synth, botId);
  const needWeights = getResourceNeedWeights(state, botId);
  const myHandSize = sumResources(self.resources);
  const myVP = computeSelfTotalVP(state);
  const isEscalationOffer = config.enableTradeEscalation && tradesOfferedThisTurn >= 1;

  const eligibleOpponents = Object.values(state.players).filter(
    (p) =>
      p.id !== botId &&
      p.connected &&
      p.resourceCount > 0 &&
      !isOpponentUnderTradeEmbargo(state, p.id, tracker),
  );
  if (eligibleOpponents.length === 0) return null;

  let bestOffer: Extract<GameAction, { type: 'offerTrade' }> | null = null;
  let bestOfferScore = -1e9;

  for (const goal of rankedGoals) {
    if (goal.missing.length !== 1) continue;
    if (vpGoalsOnly && !goal.winsGame && goal.kind !== 'city' && goal.kind !== 'settlement') {
      continue;
    }
    if (goal.kind === 'road' && !goal.winsGame && !isRoadUseful) continue;
    // Escalated 2nd offer only fires for high-impact VP builds (City/Settlement/Win) or trimming >7 cards!
    if (
      isEscalationOffer &&
      !goal.winsGame &&
      goal.kind !== 'city' &&
      goal.kind !== 'settlement' &&
      myHandSize <= 7
    ) {
      continue;
    }

    const wantRes = goal.missing[0];
    const surplusResources = RESOURCES.filter((r) => {
      if (r === wantRes) return false;
      const keep = goal.cost[r] ?? 0;
      return self.resources[r] - keep >= 1;
    });
    if (surplusResources.length === 0) continue;

    // Filter to opponents who aren't known to hold 0 of `wantRes`
    const holders = eligibleOpponents
      .filter((p) => {
        const b = tracker.beliefs[p.id];
        if (b && b.max[wantRes] <= 0) return false;
        return getProbOpponentHasResource(tracker, p.id, wantRes) >= 0.28;
      })
      .map((p) => ({
        p,
        probHasWant: getProbOpponentHasResource(tracker, p.id, wantRes),
        expWant: getExpectedOpponentResource(tracker, p.id, wantRes),
        estVP: computePublicVPFromClient(state, p.id) + estimateOpponentHiddenVP(tracker, state, p.id),
      }))
      .sort((a, b) => b.probHasWant - a.probHasWant || b.expWant - a.expWant);

    if (holders.length === 0) continue;

    for (const giveRes of surplusResources) {
      const surplusAmt = self.resources[giveRes] - (goal.cost[giveRes] ?? 0);
      const bankRate = myRates[giveRes];

      // Filter out 6-VP recipients if giving them `giveRes` jumps them to 7+ VP,
      // AND never offer Wood/Brick to an opponent 1 road from stealing OUR Longest Road (unless we win NOW!)
      const safeHolders = holders.filter((h) => {
        if (goal.winsGame || myVP >= state.settings.targetVP - 1) return true;
        if (
          state.longestRoadHolder === botId &&
          (giveRes === 'lumber' || giveRes === 'brick') &&
          analyzeOpponentStealthThreats(state, h.p.id, tracker).canStealLRIn1
        ) {
          return false;
        }
        if (h.estVP < 5.5) return true;
        const { likelyVPJump } = analyzeOpponentTradeBenefit(
          state,
          h.p.id,
          { [wantRes]: 1 },
          { [giveRes]: 1 },
          tracker,
        );
        return h.estVP + likelyVPJump < STRICT_TRADE_EMBARGO_VP;
      });
      if (safeHolders.length === 0) continue;

      // Score mutual attractiveness (1:1 preferred; 2:1 only if strictly better than bank rate & high value!)
      const candidateCounts: number[] = [1];
      const canOfferTwo =
        surplusAmt >= 2 &&
        (bankRate > 2 || state.bank[wantRes] <= 0) &&
        (goal.winsGame ||
          goal.kind === 'city' ||
          goal.kind === 'settlement' ||
          myHandSize > 7);
      if (
        canOfferTwo &&
        (surplusAmt >= 3 ||
          myHandSize > 7 ||
          goal.winsGame ||
          isEscalationOffer ||
          (config.enableMixedTrades && (goal.kind === 'city' || goal.kind === 'settlement')))
      ) {
        candidateCounts.push(2);
      }

      for (const giveCount of candidateCounts) {
        // Never offer a deal worse than or equal to our own harbor/bank rate!
        if (state.bank[wantRes] > 0 && giveCount >= bankRate) continue;
        // Skip already-tried offers this turn!
        const offerKey = formatTradeOfferKey({ [giveRes]: giveCount }, { [wantRes]: 1 });
        if (declinedTradeKeys?.has(offerKey)) continue;

        let matchQuality = 0;
        for (const h of safeHolders.slice(0, 2)) {
          const oppExpGive = getExpectedOpponentResource(tracker, h.p.id, giveRes);
          const oppNeeds = getOpponentUrgentNeeds(tracker, state, h.p.id);
          const mutualNeed = (oppExpGive < 0.5 ? 2.2 : 0.4) + oppNeeds[giveRes] * 1.1;
          matchQuality = Math.max(
            matchQuality,
            h.probHasWant * 6.0 + mutualNeed * 1.5 - h.estVP * 0.45,
          );
        }

        const costPenalty = giveCount * needWeights[giveRes] * 1.8;
        const sevenBonus = myHandSize > 7 && giveCount >= 2 ? 2.5 : 0;
        const escalationBonus = isEscalationOffer && giveCount === 2 ? 2.8 : 0;
        const totalScore =
          goal.priority * 0.25 + matchQuality + sevenBonus + escalationBonus - costPenalty;

        if (totalScore > bestOfferScore) {
          bestOfferScore = totalScore;
          const recipientIds = safeHolders.map((h) => h.p.id);
          const toPlayerIds =
            recipientIds.length === Object.keys(state.players).length - 1 ? null : recipientIds;
          bestOffer = {
            type: 'offerTrade',
            toPlayerIds,
            give: { [giveRes]: giveCount },
            get: { [wantRes]: 1 },
          };
        }
      }
    }

    // Grandmaster Mixed 2-for-1 Trade (e.g. 1 Lumber + 1 Brick -> 1 Ore for an immediate City!)
    // Dramatically boosts acceptance rate (~3x vs stingy 1:1) while still 2x cheaper than 4:1 bank
    // and trimming hand size to dodge 7-rolls!
    if (
      config.enableMixedTrades &&
      surplusResources.length >= 2 &&
      (goal.winsGame || goal.kind === 'city' || goal.kind === 'settlement' || myHandSize > 7)
    ) {
      for (let i = 0; i < surplusResources.length; i++) {
        for (let j = i + 1; j < surplusResources.length; j++) {
          const rA = surplusResources[i];
          const rB = surplusResources[j];
          // Don't offer mixed 2:1 if we can already trade either card 2:1 with our own harbor!
          if (state.bank[wantRes] > 0 && (myRates[rA] <= 2 || myRates[rB] <= 2)) continue;
          const giveObj: Partial<ResourceCounts> = { [rA]: 1, [rB]: 1 };
          const offerKey = formatTradeOfferKey(giveObj, { [wantRes]: 1 });
          if (declinedTradeKeys?.has(offerKey)) continue;

          const safeMixedHolders = holders.filter((h) => {
            if (goal.winsGame || myVP >= state.settings.targetVP - 1) return true;
            if (h.estVP < 5.0) return true;
            const { likelyVPJump } = analyzeOpponentTradeBenefit(
              state,
              h.p.id,
              { [wantRes]: 1 },
              giveObj,
              tracker,
            );
            return h.estVP + likelyVPJump < STRICT_TRADE_EMBARGO_VP;
          });
          if (safeMixedHolders.length === 0) continue;

          let matchQuality = 0;
          for (const h of safeMixedHolders.slice(0, 2)) {
            const oppNeeds = getOpponentUrgentNeeds(tracker, state, h.p.id);
            const expA = getExpectedOpponentResource(tracker, h.p.id, rA);
            const expB = getExpectedOpponentResource(tracker, h.p.id, rB);
            const mutualNeed =
              (expA < 0.5 ? 1.8 : 0.3) +
              (expB < 0.5 ? 1.8 : 0.3) +
              (oppNeeds[rA] + oppNeeds[rB]) * 1.15;
            matchQuality = Math.max(
              matchQuality,
              h.probHasWant * 6.5 + mutualNeed * 1.5 - h.estVP * 0.5,
            );
          }

          const costPenalty = (needWeights[rA] + needWeights[rB]) * 1.65;
          const sevenBonus = myHandSize > 7 ? 3.2 : 0;
          const escalationBonus = isEscalationOffer ? 4.2 : 0.6;
          const totalScore =
            goal.priority * 0.25 + matchQuality + sevenBonus + escalationBonus - costPenalty;

          if (totalScore > bestOfferScore) {
            bestOfferScore = totalScore;
            const recipientIds = safeMixedHolders.map((h) => h.p.id);
            const toPlayerIds =
              recipientIds.length === Object.keys(state.players).length - 1 ? null : recipientIds;
            bestOffer = {
              type: 'offerTrade',
              toPlayerIds,
              give: giveObj,
              get: { [wantRes]: 1 },
            };
          }
        }
      }
    }
  }

  return bestOffer;
}

export { getNeededResourcesForCost };
