import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import {
  clientStateToRuleState,
  getActivePlayerId,
  getAllOccupiedVertices,
  getIncomingTradeOffers,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  getMaritimeRates,
  hasResources,
  isDistanceRuleSatisfied,
  sumResources,
} from '../rules/queries.js';
import type {
  ClientGameState,
  GameAction,
  GamePhase,
  GameState,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  actionsMatch,
  buildAlgoAdvisorBriefing,
} from './llmAdvisor.js';
import {
  buildFullIntelligenceBriefing,
  describeTwoHopPortsFromVertex,
  describeTwoHopTargets,
  describeVertex,
  formatResourceCounts,
  RESOURCE_LABEL,
} from './llmBriefing.js';
import {
  computeLongestRoadAfterEdge,
  computePublicVPFromClient,
  computeSelfTotalVP,
  getNeededResourcesForCost,
  getVertexHarbor,
  getVertexInfo,
} from './scoring.js';
import { analyzeBoardForSetup, classifyDraftSeat } from './setup.js';
import {
  getExpectedOpponentResource,
  getOpponentUrgentNeeds,
  getStealDistribution,
  getUnseenDevCounts,
  type CardTrackerState,
} from './tracker.js';
import { isOpponentUnderTradeEmbargo } from './trading.js';

export { formatRedactedEventForLlm } from './llmBriefing.js';

export type LlmDecisionTier = 'deep' | 'tactical' | 'quick';

export interface LlmMenuOption {
  index: number;
  label: string;
  actions: GameAction[];
  isEndAction?: boolean;
}

export interface LlmDecisionPrompt {
  tier: LlmDecisionTier;
  phase: GamePhase;
  allowEndTurnAfter: boolean;
  options: LlmMenuOption[];
  systemPrompt: string;
  userPrompt: string;
}

export interface LlmMenuOptions {
  tradesOfferedThisTurn?: number;
  allowBanter?: boolean;
  /** Strictly redacted per-bot CardTrackerState (zero hidden-info cheating). */
  tracker?: CardTrackerState;
  /** Compact chronological log of recent redacted table events visible to this bot. */
  recentEvents?: readonly string[];
}

interface RawMenuItem {
  label: string;
  actions: GameAction[];
  isEndAction?: boolean;
}

interface RankedRoad {
  edgeId: string;
  lr: { before: number; after: number; takesLongestRoad: boolean };
  score: number;
}

function rankLegalRoads(
  state: ClientGameState,
  botId: string,
  legalRoads: readonly string[],
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): RankedRoad[] {
  const board = state.board;
  return legalRoads
    .map((edgeId) => {
      const lr = computeLongestRoadAfterEdge(state, botId, edgeId);
      const pair = board.edgeToVertices[edgeId] ?? [];
      let opensBestPips = 0;
      let opensPort = false;
      for (const ep of pair) {
        if (isDistanceRuleSatisfied(board, occupiedVerts, ep)) {
          const info = getVertexInfo(board, ep);
          opensBestPips = Math.max(opensBestPips, info.totalPips);
          if (info.harbor) opensPort = true;
        }
      }
      return {
        edgeId,
        lr,
        score:
          (lr.takesLongestRoad ? 50 : 0) +
          (lr.after - lr.before) * 4 +
          opensBestPips +
          (opensPort ? 4 : 0),
      };
    })
    .sort((a, b) => b.score - a.score);
}

function generateDiscardCandidates(hand: ResourceCounts, required: number): Partial<ResourceCounts>[] {
  const candidates: Partial<ResourceCounts>[] = [];
  const seen = new Set<string>();

  const pushValid = (discard: Partial<ResourceCounts>) => {
    let total = 0;
    const normalized: Partial<ResourceCounts> = {};
    for (const r of RESOURCES) {
      const amt = Math.min(hand[r], Math.max(0, Math.floor(discard[r] ?? 0)));
      if (amt > 0) {
        normalized[r] = amt;
        total += amt;
      }
    }
    if (total !== required) return;
    const key = RESOURCES.map((r) => normalized[r] ?? 0).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(normalized);
  };

  const buildKeeping = (keepGoal: Partial<ResourceCounts>, dropOrder: readonly Resource[]) => {
    const rem = { ...hand };
    const drop: Partial<ResourceCounts> = {};
    let left = required;

    for (const r of dropOrder) {
      if (left <= 0) break;
      const keep = keepGoal[r] ?? 0;
      const surplus = Math.max(0, rem[r] - keep);
      if (surplus > 0) {
        const take = Math.min(left, surplus);
        drop[r] = (drop[r] ?? 0) + take;
        rem[r] -= take;
        left -= take;
      }
    }
    for (const r of dropOrder) {
      if (left <= 0) break;
      if (rem[r] > 0) {
        const take = Math.min(left, rem[r]);
        drop[r] = (drop[r] ?? 0) + take;
        rem[r] -= take;
        left -= take;
      }
    }
    pushValid(drop);
  };

  const byAbundance = [...RESOURCES].sort((a, b) => hand[b] - hand[a]);
  buildKeeping({}, byAbundance);
  buildKeeping(BUILDING_COSTS.city, ['wool', 'lumber', 'brick', 'grain', 'ore']);
  buildKeeping(BUILDING_COSTS.settlement, ['ore', 'wool', 'lumber', 'brick', 'grain']);
  buildKeeping(BUILDING_COSTS.devCard, ['brick', 'lumber', 'wool', 'grain', 'ore']);
  buildKeeping(BUILDING_COSTS.road, ['wool', 'ore', 'grain', 'lumber', 'brick']);
  buildKeeping({ ore: 2, grain: 2 }, byAbundance);
  buildKeeping({ lumber: 1, brick: 1, grain: 1, wool: 1 }, byAbundance);

  const rem = { ...hand };
  const drop: Partial<ResourceCounts> = {};
  let left = required;
  while (left > 0) {
    const sorted = [...RESOURCES].filter((r) => rem[r] > 0).sort((a, b) => rem[b] - rem[a]);
    if (sorted.length === 0) break;
    const r = sorted[0];
    rem[r]--;
    drop[r] = (drop[r] ?? 0) + 1;
    left--;
  }
  pushValid(drop);

  return candidates.slice(0, 8);
}

/**
 * Returns an immediate deterministic action when there is ZERO strategic choice
 * (saves ~70% of Gemini API calls with zero loss in LLM agency!).
 */
export function getZeroChoiceBotAction(
  state: ClientGameState,
  botId: string,
  options: LlmMenuOptions = {},
): GameAction | null {
  const self = state.self;
  if (!self || self.id !== botId) return null;
  if (state.phase === 'lobby' || state.phase === 'gameover') return null;

  if (sumResources(self.pendingClaims) > 0) {
    return { type: 'claimAll' };
  }

  if (state.phase === 'discard') {
    const req = state.discardRequired[botId];
    if (req && req > 0) {
      const heldTypes = RESOURCES.filter((r) => self.resources[r] > 0);
      if (heldTypes.length === 1) {
        return { type: 'discardCards', resources: { [heldTypes[0]]: req } };
      }
    }
    return null;
  }

  if (state.phase === 'main') {
    const incoming = getIncomingTradeOffers(state, botId);
    if (incoming.length > 0) {
      const offer = incoming[0];
      if (!hasResources(self.resources, offer.get)) {
        return { type: 'declineTrade', offerId: offer.id };
      }
      return null;
    }
  }

  const activeId = getActivePlayerId(state);
  if (activeId !== botId) return null;

  if (state.phase === 'order_roll') {
    return { type: 'rollDice' };
  }

  const synth = clientStateToRuleState(state);

  if (state.phase === 'setup' && state.setup) {
    if (state.setup.step === 'settlement') {
      const legal = getLegalSettlementVertices(synth, botId, true);
      if (legal.length === 1) return { type: 'placeSetupSettlement', vertexId: legal[0] };
      return null;
    }
    const legalRoads = getLegalRoadEdges(synth, botId, state.setup.lastSettlementVertexId);
    if (legalRoads.length === 1) return { type: 'placeSetupRoad', edgeId: legalRoads[0] };
    return null;
  }

  if (state.phase === 'roll') {
    const hasPlayableKnight =
      !self.playedDevThisTurn &&
      self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < state.turnNumber);
    if (!hasPlayableKnight) return { type: 'rollDice' };
    return null;
  }

  if (state.phase === 'robber_steal') {
    if (state.robberCandidates.length === 1) {
      return { type: 'stealCard', victimId: state.robberCandidates[0] };
    }
    return null;
  }

  if (state.phase === 'road_building') {
    const edges = getLegalRoadEdges(synth, botId);
    if (edges.length === 1) return { type: 'placeFreeRoad', edgeId: edges[0] };
    return null;
  }

  if (state.phase === 'main' || state.phase === 'sbp') {
    const menu = buildMainOrSbpMenu(state, botId, options);
    if (menu.length === 1 && menu[0].isEndAction) {
      return menu[0].actions[0];
    }
  }

  return null;
}

function appendDirectBuildOptions(
  items: RawMenuItem[],
  state: ClientGameState,
  botId: string,
  legalCities: readonly string[],
  legalSets: readonly string[],
  rankedRoads: readonly RankedRoad[],
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): void {
  const self = state.self!;
  const board = state.board;

  if (legalCities.length > 0 && hasResources(self.resources, BUILDING_COSTS.city)) {
    const sorted = [...legalCities].sort(
      (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
    );
    for (const v of sorted.slice(0, 5)) {
      items.push({
        label: `Build City @ ${v} (${describeVertex(board, v)}) [+1 VP, 2x yield]`,
        actions: [{ type: 'buildCity', vertexId: v }],
      });
    }
  }

  if (legalSets.length > 0 && hasResources(self.resources, BUILDING_COSTS.settlement)) {
    const sorted = [...legalSets].sort(
      (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
    );
    for (const v of sorted.slice(0, 6)) {
      items.push({
        label: `Build Settlement @ ${v} (${describeVertex(board, v)}) [+1 VP]`,
        actions: [{ type: 'buildSettlement', vertexId: v }],
      });
    }
  }

  if (
    rankedRoads.length > 0 &&
    self.pieces.roads.length < PIECE_LIMITS.roads &&
    hasResources(self.resources, BUILDING_COSTS.road)
  ) {
    for (const r of rankedRoads.slice(0, 6)) {
      const lrTag = r.lr.takesLongestRoad
        ? ' [CLAIMS LONGEST ROAD +2 VP!]'
        : r.lr.after > r.lr.before
          ? ` [Road len ${r.lr.before}->${r.lr.after}]`
          : '';
      items.push({
        label: `Build Road @ ${r.edgeId} -> ${describeTwoHopTargets(board, occupiedVerts, r.edgeId)}${lrTag}`,
        actions: [{ type: 'buildRoad', edgeId: r.edgeId }],
      });
    }
  }

  if (state.devDeckCount > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
    const unseen = getUnseenDevCounts(state, botId);
    const totalUnseen = Math.max(
      1,
      unseen.knight + unseen.vp + unseen.roadBuilding + unseen.yearOfPlenty + unseen.monopoly,
    );
    const vpPct = Math.round((unseen.vp / totalUnseen) * 100);
    const knPct = Math.round((unseen.knight / totalUnseen) * 100);
    items.push({
      label: `Buy Development Card (1 Ore+1 Wheat+1 Sheep; ${state.devDeckCount} left | unseen odds ~${knPct}% Knight, ~${vpPct}% VP)`,
      actions: [{ type: 'buyDevCard' }],
    });
  }
}

function appendDevCardOptions(
  items: RawMenuItem[],
  state: ClientGameState,
  botId: string,
  hasLegalRoads: boolean,
  tracker?: CardTrackerState,
): void {
  const self = state.self!;
  const isMain = state.phase === 'main';
  const canPlayDev = isMain || state.settings.sbpAllowPlayDevCards;
  if (!canPlayDev || self.playedDevThisTurn) return;

  const playableTypes = new Set(
    self.devCards
      .filter((c) => c.type !== 'vp' && c.boughtTurn < state.turnNumber)
      .map((c) => c.type),
  );

  if (playableTypes.has('knight')) {
    const takesArmy =
      state.largestArmyHolder !== botId &&
      self.playedKnights + 1 >= Math.max(3, state.largestArmyCount + 1);
    items.push({
      label: `Play Knight (move robber + steal${takesArmy ? ' — CLAIMS LARGEST ARMY +2 VP!' : ''})`,
      actions: [{ type: 'playKnight' }],
    });
  }

  if (playableTypes.has('roadBuilding') && hasLegalRoads && self.pieces.roads.length < PIECE_LIMITS.roads) {
    items.push({
      label: `Play Road Building (place up to 2 free roads)`,
      actions: [{ type: 'playRoadBuilding' }],
    });
  }

  if (playableTypes.has('yearOfPlenty')) {
    const yopPairs: Array<[Resource, Resource]> = [];
    const addPair = (a: Resource, b: Resource) => {
      if (state.bank[a] < (a === b ? 2 : 1) || state.bank[b] < 1) return;
      const key = [a, b].sort().join('+');
      if (!yopPairs.some((p) => [...p].sort().join('+') === key)) {
        yopPairs.push([a, b]);
      }
    };
    for (const cost of [BUILDING_COSTS.city, BUILDING_COSTS.settlement, BUILDING_COSTS.road, BUILDING_COSTS.devCard]) {
      const miss = getNeededResourcesForCost(self.resources, cost);
      if (miss.length === 2) addPair(miss[0], miss[1]);
      else if (miss.length === 1) addPair(miss[0], 'ore');
    }
    addPair('ore', 'grain');
    addPair('lumber', 'brick');
    for (const [a, b] of yopPairs.slice(0, 5)) {
      items.push({
        label: `Play Year of Plenty -> take ${RESOURCE_LABEL[a]} + ${RESOURCE_LABEL[b]}`,
        actions: [{ type: 'playYearOfPlenty', resources: [a, b] }],
      });
    }
  }

  if (playableTypes.has('monopoly')) {
    for (const r of RESOURCES) {
      const estOppHeld = tracker
        ? state.turnOrder
            .filter((id) => id !== botId)
            .reduce((sum, id) => sum + getExpectedOpponentResource(tracker, id, r), 0)
        : null;
      const estNote =
        estOppHeld !== null ? `, tracker est ~${estOppHeld.toFixed(1)} held by opponents` : '';
      items.push({
        label: `Play Monopoly on ${RESOURCE_LABEL[r]} (bank has ${state.bank[r]} left${estNote})`,
        actions: [{ type: 'playMonopoly', resource: r }],
      });
    }
  }
}

function appendMaritimeAndMacroOptions(
  items: RawMenuItem[],
  state: ClientGameState,
  botId: string,
  synth: GameState,
  legalCities: readonly string[],
  legalSets: readonly string[],
  rankedRoads: readonly RankedRoad[],
): void {
  const self = state.self!;
  const isMain = state.phase === 'main';
  if (!isMain && !state.settings.sbpAllowMaritime) return;

  const board = state.board;
  const rates = getMaritimeRates(synth, botId);
  const tradableGive = RESOURCES.filter((r) => self.resources[r] >= rates[r]);
  const macroKeys = new Set<string>();

  const bestCity =
    legalCities.length > 0
      ? [...legalCities].sort(
          (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
        )[0]
      : null;
  const bestSet =
    legalSets.length > 0
      ? [...legalSets].sort(
          (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
        )[0]
      : null;
  const bestRoad =
    rankedRoads.length > 0 && self.pieces.roads.length < PIECE_LIMITS.roads
      ? rankedRoads[0].edgeId
      : null;

  for (const giveRes of tradableGive) {
    const rate = rates[giveRes];
    const afterSpend = { ...self.resources, [giveRes]: self.resources[giveRes] - rate };

    const checkMacroGoal = (
      goalName: string,
      cost: Partial<ResourceCounts>,
      buildAction: GameAction,
    ) => {
      const miss = getNeededResourcesForCost(afterSpend, cost);
      if (miss.length !== 1) return;
      const wantRes = miss[0];
      if (wantRes === giveRes || state.bank[wantRes] <= 0) return;
      const key = `${giveRes}->${wantRes}:${goalName}`;
      if (macroKeys.has(key)) return;
      macroKeys.add(key);
      items.push({
        label: `MACRO: Bank Trade ${rate} ${RESOURCE_LABEL[giveRes]} -> 1 ${RESOURCE_LABEL[wantRes]}, then ${goalName}`,
        actions: [
          {
            type: 'maritimeTrade',
            giveResource: giveRes,
            giveAmount: rate,
            getResource: wantRes,
          },
          buildAction,
        ],
      });
    };

    if (bestCity) {
      checkMacroGoal(`Build City @ ${bestCity}`, BUILDING_COSTS.city, {
        type: 'buildCity',
        vertexId: bestCity,
      });
    }
    if (bestSet) {
      checkMacroGoal(`Build Settlement @ ${bestSet}`, BUILDING_COSTS.settlement, {
        type: 'buildSettlement',
        vertexId: bestSet,
      });
    }
    if (bestRoad) {
      checkMacroGoal(`Build Road @ ${bestRoad}`, BUILDING_COSTS.road, {
        type: 'buildRoad',
        edgeId: bestRoad,
      });
    }
    if (state.devDeckCount > 0) {
      checkMacroGoal('Buy Dev Card', BUILDING_COSTS.devCard, { type: 'buyDevCard' });
    }
  }

  const handCount = sumResources(self.resources);
  if (tradableGive.length > 0 && (handCount > 7 || macroKeys.size === 0)) {
    let addedStandalone = 0;
    for (const giveRes of tradableGive) {
      const rate = rates[giveRes];
      const wants = RESOURCES.filter((r) => r !== giveRes && state.bank[r] > 0);
      wants.sort((a, b) => self.resources[a] - self.resources[b]);
      for (const wantRes of wants.slice(0, 2)) {
        if (addedStandalone >= 4) break;
        items.push({
          label: `Bank Trade ${rate} ${RESOURCE_LABEL[giveRes]} -> 1 ${RESOURCE_LABEL[wantRes]}`,
          actions: [
            {
              type: 'maritimeTrade',
              giveResource: giveRes,
              giveAmount: rate,
              getResource: wantRes,
            },
          ],
        });
        addedStandalone++;
      }
    }
  }
}

function appendOutgoingTradeOptions(
  items: RawMenuItem[],
  state: ClientGameState,
  botId: string,
  synth: GameState,
  legalCities: readonly string[],
  legalSets: readonly string[],
  hasLegalRoads: boolean,
  options: LlmMenuOptions,
): void {
  const self = state.self!;
  if (
    state.phase !== 'main' ||
    (options.tradesOfferedThisTurn ?? 0) > 0 ||
    sumResources(self.resources) < 2
  ) {
    return;
  }

  const tracker = options.tracker;
  const rates = getMaritimeRates(synth, botId);
  const eligibleTargets = state.turnOrder.filter((id) => {
    if (id === botId) return false;
    const p = state.players[id];
    return p && p.resourceCount > 0 && !isOpponentUnderTradeEmbargo(state, id, tracker);
  });
  if (eligibleTargets.length === 0) return;

  const surplus = [...RESOURCES]
    .filter((r) => self.resources[r] >= 1)
    .sort((a, b) => self.resources[b] - self.resources[a]);
  const neededGoals: Array<{ res: Resource; reason: string }> = [];
  const seenWant = new Set<Resource>();

  const addNeeded = (cost: Partial<ResourceCounts>, reason: string) => {
    const miss = getNeededResourcesForCost(self.resources, cost);
    if (miss.length === 1 && !seenWant.has(miss[0])) {
      seenWant.add(miss[0]);
      neededGoals.push({ res: miss[0], reason });
    }
  };
  if (legalCities.length > 0) addNeeded(BUILDING_COSTS.city, 'City');
  if (legalSets.length > 0) addNeeded(BUILDING_COSTS.settlement, 'Settlement');
  if (state.devDeckCount > 0) addNeeded(BUILDING_COSTS.devCard, 'Dev');
  if (hasLegalRoads) addNeeded(BUILDING_COSTS.road, 'Road');

  let addedTrades = 0;
  for (const { res: want, reason } of neededGoals) {
    if (addedTrades >= 5) break;
    const give =
      surplus.find((r) => r !== want && self.resources[r] >= 2) ??
      surplus.find((r) => r !== want);
    if (!give) continue;

    const likelyHolders = tracker
      ? eligibleTargets
          .map((id) => ({ id, est: getExpectedOpponentResource(tracker, id, want) }))
          .filter((x) => x.est >= 0.6)
          .sort((a, b) => b.est - a.est)
      : [];

    if (likelyHolders.length > 0) {
      const top = likelyHolders[0];
      const targetName = state.players[top.id]?.name ?? top.id;
      items.push({
        label: `Offer 1:1 Trade to ${targetName} (est ${top.est.toFixed(1)} ${RESOURCE_LABEL[want]}): Give 1 ${RESOURCE_LABEL[give]} -> Ask 1 ${RESOURCE_LABEL[want]} (for ${reason})`,
        actions: [
          {
            type: 'offerTrade',
            toPlayerIds: [top.id],
            give: { [give]: 1 },
            get: { [want]: 1 },
          },
        ],
      });
      addedTrades++;
    }

    if (addedTrades < 5 && (likelyHolders.length === 0 || eligibleTargets.length > 1)) {
      items.push({
        label: `Offer 1:1 Trade to Table (non-leaders): Give 1 ${RESOURCE_LABEL[give]} -> Ask 1 ${RESOURCE_LABEL[want]} (for ${reason})`,
        actions: [
          {
            type: 'offerTrade',
            toPlayerIds: eligibleTargets,
            give: { [give]: 1 },
            get: { [want]: 1 },
          },
        ],
      });
      addedTrades++;
    }

    // Only offer a 2:1 sweet player trade if NOT dominated by our own 2:1 harbor!
    const bankBeatsTwoForOne = rates[give] <= 2 && state.bank[want] > 0;
    if (
      addedTrades < 5 &&
      !bankBeatsTwoForOne &&
      (reason === 'City' || reason === 'Settlement') &&
      self.resources[give] >= 3
    ) {
      const targetIds = likelyHolders.length > 0 ? likelyHolders.map((h) => h.id) : eligibleTargets;
      items.push({
        label: `Offer 2:1 Sweet Trade: Give 2 ${RESOURCE_LABEL[give]} -> Ask 1 ${RESOURCE_LABEL[want]} (for ${reason})`,
        actions: [
          {
            type: 'offerTrade',
            toPlayerIds: targetIds,
            give: { [give]: 2 },
            get: { [want]: 1 },
          },
        ],
      });
      addedTrades++;
    }
  }
}

function buildMainOrSbpMenu(
  state: ClientGameState,
  botId: string,
  options: LlmMenuOptions,
): LlmMenuOption[] {
  if (!state.self) return [];
  const isMain = state.phase === 'main';
  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);
  const legalCities = getLegalCityVertices(synth, botId);
  const legalSets = getLegalSettlementVertices(synth, botId, false);
  const legalRoads = getLegalRoadEdges(synth, botId);
  const rankedRoads = rankLegalRoads(state, botId, legalRoads, occupiedVerts);

  const items: RawMenuItem[] = [];
  appendDirectBuildOptions(items, state, botId, legalCities, legalSets, rankedRoads, occupiedVerts);
  appendDevCardOptions(items, state, botId, rankedRoads.length > 0, options.tracker);
  appendMaritimeAndMacroOptions(items, state, botId, synth, legalCities, legalSets, rankedRoads);
  appendOutgoingTradeOptions(items, state, botId, synth, legalCities, legalSets, rankedRoads.length > 0, options);

  items.push({
    label: isMain ? 'End Turn' : 'Pass Special Building Phase',
    actions: [isMain ? { type: 'endTurn' } : { type: 'passSbp' }],
    isEndAction: true,
  });

  return items.map((item, index) => ({ index, ...item }));
}

export function classifyDecisionTier(state: ClientGameState, botId: string): LlmDecisionTier {
  if (state.phase === 'setup') return 'deep';
  if (state.phase === 'robber_move' || state.phase === 'robber_steal') return 'deep';
  if (state.phase === 'sbp') return 'quick';
  if (state.phase === 'main') {
    if (getIncomingTradeOffers(state, botId).length > 0) return 'quick';
    const myVP = computeSelfTotalVP(state);
    const maxOppVP = Math.max(
      0,
      ...state.turnOrder
        .filter((id) => id !== botId)
        .map((id) => computePublicVPFromClient(state, id)),
    );
    if (myVP >= state.settings.targetVP - 3 || maxOppVP >= state.settings.targetVP - 3) {
      return 'deep';
    }
    return 'tactical';
  }
  return 'tactical';
}

/**
 * Builds the complete redacted prompt + enumerated legal-action menu for Gemini.
 * Returns `null` if no legal decision is required for `botId`.
 */
export function buildLlmDecisionPrompt(
  state: ClientGameState,
  botId: string,
  options: LlmMenuOptions = {},
): LlmDecisionPrompt | null {
  const self = state.self;
  if (!self || self.id !== botId) return null;
  if (state.phase === 'lobby' || state.phase === 'gameover') return null;

  const board = state.board;
  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);
  const tier = classifyDecisionTier(state, botId);
  const tracker = options.tracker;

  let menu: LlmMenuOption[] = [];
  let situationHeader = '';
  let allowEndTurnAfter = false;

  if (state.phase === 'discard') {
    const req = state.discardRequired[botId];
    if (!req || req <= 0) return null;
    const combos = generateDiscardCandidates(self.resources, req);
    menu = combos.map((c, index) => ({
      index,
      label: `Discard: ${formatResourceCounts(c)}`,
      actions: [{ type: 'discardCards', resources: c }],
    }));
    situationHeader = `A 7 was rolled! You must discard exactly ${req} cards. Keep cards that build Cities, Settlements, or Dev Cards and dump abundant/re-earnable surplus.`;
  } else if (state.phase === 'main' && getIncomingTradeOffers(state, botId).length > 0) {
    const offer = getIncomingTradeOffers(state, botId)[0];
    const proposer = state.players[offer.fromPlayerId];
    const proposerVP = computePublicVPFromClient(state, offer.fromPlayerId);
    const embargo = isOpponentUnderTradeEmbargo(state, offer.fromPlayerId, tracker);

    const myRates = getMaritimeRates(synth, botId);
    let giveTotal = 0;
    let harborCredits = 0;
    for (const r of RESOURCES) {
      const amt = offer.get[r] ?? 0;
      if (amt > 0) harborCredits += Math.floor(amt / myRates[r]);
      giveTotal += offer.give[r] ?? 0;
    }
    const harborDominated = giveTotal > 0 && harborCredits >= giveTotal;

    const warnings: string[] = [];
    if (embargo) warnings.push('CRITICAL: Proposer is >=7 VP (est/public) — STRONG TRADE EMBARGO, decline to avoid kingmaking!');
    if (harborDominated) warnings.push('NOTE: Your own harbor/bank rate already matches or beats this trade!');

    situationHeader = `INCOMING TRADE from ${proposer?.name ?? offer.fromPlayerId} (${proposerVP} public VP): They GIVE you [${formatResourceCounts(offer.give)}] and WANT [${formatResourceCounts(offer.get)}].${warnings.length ? ` ${warnings.join(' ')}` : ''}`;
    menu = [
      {
        index: 0,
        label: `Accept Trade (Give ${formatResourceCounts(offer.get)} -> Get ${formatResourceCounts(offer.give)})`,
        actions: [{ type: 'acceptTrade', offerId: offer.id }],
      },
      {
        index: 1,
        label: `Decline Trade`,
        actions: [{ type: 'declineTrade', offerId: offer.id }],
      },
    ];
  } else {
    if (getActivePlayerId(state) !== botId) return null;

    if (state.phase === 'setup' && state.setup) {
      const analysis = analyzeBoardForSetup(state);
      const seatRole = classifyDraftSeat(state, botId);
      if (state.setup.step === 'settlement') {
        const legal = getLegalSettlementVertices(synth, botId, true);
        if (legal.length === 0) return null;

        const byPips = [...legal].sort((a, b) => {
          const ia = getVertexInfo(board, a);
          const ib = getVertexInfo(board, b);
          return ib.totalPips * 10 + ib.distinctResources.size - (ia.totalPips * 10 + ia.distinctResources.size);
        });
        const shortlist = byPips.slice(0, 14);
        const shortSet = new Set(shortlist);
        for (const v of legal) {
          if (shortlist.length >= 16) break;
          const h = getVertexHarbor(board, v);
          if (h && h !== 'generic' && !shortSet.has(v)) {
            shortSet.add(v);
            shortlist.push(v);
          }
        }

        const seatIdx = state.turnOrder.indexOf(botId);
        const round = state.setup.round;
        const topPortCluster = analysis.portClusters[0];
        const portHint = topPortCluster
          ? ` Best 2:1 Port Cluster: ${RESOURCE_LABEL[topPortCluster.resource]} (max cluster ${topPortCluster.bestClusterPips}p${topPortCluster.hasDirectCorridor ? ', direct 2-hop corridor!' : ''}).`
          : '';
        situationHeader = `SETUP ROUND ${round} (Seat ${seatIdx + 1}/${state.turnOrder.length}, role: ${seatRole}; board archetype: ${analysis.dominantArchetype}).${portHint} ${round === 1 ? 'Pick your opening settlement: lock scarce bottlenecks, strong synergy (OWS vs Road/Expansion vs 2:1 Port engine), and open expansion corridors.' : 'Pick your 2nd settlement (grants starting cards!): complement Round 1, cover missing key resources (especially Wheat/Ore), avoid double-sitting on the same 6/8 hex, and value strong Turn-1 starting hand tempo.'}`;
        menu = shortlist.map((v, index) => ({
          index,
          label: `Settlement @ ${v}: ${describeVertex(board, v)}${describeTwoHopPortsFromVertex(board, occupiedVerts, v)}`,
          actions: [{ type: 'placeSetupSettlement', vertexId: v }],
        }));
      } else {
        const fromV = state.setup.lastSettlementVertexId;
        const legalRoads = getLegalRoadEdges(synth, botId, fromV);
        if (legalRoads.length === 0) return null;
        situationHeader = `SETUP ROAD from ${fromV ?? 'settlement'}: Point straight toward the highest-value open settlement spot or matching 2:1/3:1 port, avoiding dead-end coastal traps.`;
        menu = legalRoads.map((e, index) => ({
          index,
          label: `Road @ ${e} -> reaches ${describeTwoHopTargets(board, occupiedVerts, e, fromV)}`,
          actions: [{ type: 'placeSetupRoad', edgeId: e }],
        }));
      }
    } else if (state.phase === 'roll') {
      situationHeader = `PRE-ROLL DECISION: You have a playable Knight. Play it before rolling if the robber currently blocks your high-pip hexes (>=3p) or if playing it wins Largest Army; otherwise roll first.`;
      menu = [
        { index: 0, label: 'Roll Dice', actions: [{ type: 'rollDice' }] },
        { index: 1, label: 'Play Pre-Roll Knight', actions: [{ type: 'playKnight' }] },
      ];
    } else if (state.phase === 'robber_move') {
      const hexEntries = board.hexOrder
        .filter((hId) => hId !== state.robberHexId)
        .map((hId) => {
          const hex = board.hexes[hId];
          const res = TERRAIN_TO_RESOURCE[hex.terrain];
          const pips = hex.numberToken ? (PIPS_BY_NUMBER[hex.numberToken] ?? 0) : 0;
          let touchesSelf = false;
          let oppScore = 0;
          const oppDesc: string[] = [];
          for (const v of board.hexToVertices[hId] ?? []) {
            const occ = occupiedVerts.get(v);
            if (!occ) continue;
            if (occ.playerId === botId) {
              touchesSelf = true;
            } else {
              const p = state.players[occ.playerId];
              const vp = computePublicVPFromClient(state, occ.playerId);
              const mult = occ.kind === 'city' ? 2 : 1;
              const urgentHit =
                tracker && res && getOpponentUrgentNeeds(tracker, state, occ.playerId)[res] >= 0.5;
              oppScore +=
                (vp + 1) * (pips + 1) * mult +
                (p && p.resourceCount > 0 ? 15 : 0) +
                (urgentHit ? 20 : 0);

              let stealHint = '';
              if (tracker && p && p.resourceCount > 0) {
                const dist = getStealDistribution(tracker, occ.playerId);
                const topRes = [...RESOURCES]
                  .filter((r) => dist[r] >= 0.2)
                  .sort((a, b) => dist[b] - dist[a])
                  .slice(0, 2)
                  .map((r) => `${Math.round(dist[r] * 100)}% ${RESOURCE_LABEL[r]}`);
                if (topRes.length > 0) stealHint = `, steal: ${topRes.join('/')}`;
              }
              oppDesc.push(
                `${p?.name ?? occ.playerId}(${vp}VP,${occ.kind},${p?.resourceCount ?? 0}c${urgentHit ? ', URGENT NEED' : ''}${stealHint})`,
              );
            }
          }
          return { hId, res, num: hex.numberToken, pips, touchesSelf, oppScore, oppDesc };
        });

      const oppClean = hexEntries
        .filter((x) => !x.touchesSelf && x.oppDesc.length > 0)
        .sort((a, b) => b.oppScore - a.oppScore)
        .slice(0, 14);

      if (oppClean.length > 0) {
        menu = oppClean.map((x, index) => ({
          index,
          label: `Robber -> ${x.hId} (${x.num ?? '-'}-${x.res ? RESOURCE_LABEL[x.res] : 'Desert'}, ${x.pips}p) | Hits: ${x.oppDesc.join('; ')}`,
          actions: [{ type: 'moveRobber', hexId: x.hId }],
        }));
      } else {
        // Fallback: prefer neutral hexes not touching self before self-touching hexes
        const neutral = hexEntries.filter((x) => !x.touchesSelf);
        const fallback = (neutral.length > 0 ? neutral : hexEntries)[0];
        const fallbackHex = fallback?.hId ?? board.hexOrder.find((h) => h !== state.robberHexId) ?? board.hexOrder[0];
        menu = [{ index: 0, label: `Move Robber -> ${fallbackHex}`, actions: [{ type: 'moveRobber', hexId: fallbackHex }] }];
      }
      situationHeader = `ROBBER MOVE: Block the biggest leader's strongest Ore/Wheat/high-pip hex (especially URGENT NEED hexes) and maximize expected steal value!`;
    } else if (state.phase === 'robber_steal') {
      situationHeader = `ROBBER STEAL: Pick which opponent to steal 1 random card from based on threat + CardTracker steal probabilities.`;
      menu = state.robberCandidates.map((oppId, index) => {
        const p = state.players[oppId];
        const vp = computePublicVPFromClient(state, oppId);
        let distNote = '';
        if (tracker) {
          const dist = getStealDistribution(tracker, oppId);
          const odds = [...RESOURCES]
            .filter((r) => dist[r] >= 0.15)
            .sort((a, b) => dist[b] - dist[a])
            .map((r) => `${Math.round(dist[r] * 100)}% ${RESOURCE_LABEL[r]}`);
          if (odds.length > 0) distNote = ` | Tracker steal odds: ${odds.join(', ')}`;
        }
        return {
          index,
          label: `Steal from ${p?.name ?? oppId} (${vp} public VP, ${p?.resourceCount ?? 0} cards${distNote})`,
          actions: [{ type: 'stealCard', victimId: oppId }],
        };
      });
    } else if (state.phase === 'road_building') {
      const legalRoads = getLegalRoadEdges(synth, botId);
      if (legalRoads.length === 0) return null;
      const ranked = rankLegalRoads(state, botId, legalRoads, occupiedVerts).slice(0, 12);
      situationHeader = `FREE ROAD (${state.roadBuildingRemaining} left): Choose best road edge for expansion, port access, or Longest Road.`;
      menu = ranked.map((r, index) => ({
        index,
        label: `Free Road @ ${r.edgeId} -> ${describeTwoHopTargets(board, occupiedVerts, r.edgeId)}${r.lr.takesLongestRoad ? ' [LONGEST ROAD +2 VP!]' : ''}`,
        actions: [{ type: 'placeFreeRoad', edgeId: r.edgeId }],
      }));
    } else if (state.phase === 'main' || state.phase === 'sbp') {
      menu = buildMainOrSbpMenu(state, botId, options);
      allowEndTurnAfter = true;
      situationHeader =
        state.phase === 'main'
          ? `MAIN TURN: Use the full map, port proximity, and CardTracker intel above to pick the highest-EV move (or 2-step MACRO). Set "endTurnAfter": true if you will have no further useful moves after this action.`
          : `SPECIAL BUILDING PHASE: Build/buy if strong (or trim >7 hand), otherwise pass.`;
    }
  }

  if (menu.length === 0) return null;

  // Compute full Grandmaster Algo Engine quantitative briefing & guarantee its top pick is in OPTIONS!
  const advice = buildAlgoAdvisorBriefing(
    state,
    botId,
    tracker,
    options.tradesOfferedThisTurn ?? 0,
  );

  let algoOptionIndex = -1;
  if (advice.recommendedAction) {
    algoOptionIndex = menu.findIndex(
      (opt) => opt.actions.length === 1 && actionsMatch(opt.actions[0], advice.recommendedAction!),
    );
    // Also check if a 2-step macro starts with the recommended maritimeTrade
    if (algoOptionIndex === -1 && advice.recommendedAction.type === 'maritimeTrade') {
      algoOptionIndex = menu.findIndex(
        (opt) => actionsMatch(opt.actions[0], advice.recommendedAction!),
      );
    }
    // If algo's recommended legal move wasn't in our top-K shortlist, inject it right at the top!
    if (algoOptionIndex === -1) {
      const injectedLabel = describeInjectedAlgoAction(state, advice.recommendedAction);
      if (injectedLabel) {
        menu = [
          {
            index: 0,
            label: injectedLabel,
            actions: [advice.recommendedAction],
            isEndAction:
              advice.recommendedAction.type === 'endTurn' ||
              advice.recommendedAction.type === 'passSbp',
          },
          ...menu.map((m, i) => ({ ...m, index: i + 1 })),
        ];
        algoOptionIndex = 0;
      }
    }
  }

  const banterRule = options.allowBanter
    ? `Include a short, fun 1-line Catan table-talk "banter" (<= 85 chars) matching your move — NEVER mention your exact hand resources, hidden VP cards, or private dev cards in banter!`
    : `Set "banter" to "".`;

  const systemPrompt = [
    `You are an UNBEATABLE World-Champion Settlers of Catan Grandmaster playing to win (first to ${state.settings.targetVP} VP).`,
    `You receive the COMPLETE public board hex map, harbor ownership & 2-hop proximity, every player's production/wants/surplus/road-length, exact bank stock & unseen dev deck counts, a 100%-legal public CardTracker estimate of opponents' hands, recent table events, AND the quantitative output of a 5-depth Beam Search / Snake-Draft Minimax Algo Engine.`,
    `HOW TO PLAY UNBEATABLY:`,
    `1) If the Algo Engine flags a GUARANTEED WINNING LINE, ALWAYS execute it immediately.`,
    `2) Use the Algo Engine's exact quantitative scores (beam search, setup snake-draft lookahead, exhaustive discard optimizer, robber threat math) as your strong mathematical foundation — follow it unless you spot an even stronger strategic/diplomatic edge (like a port race, trade timing, or multi-turn synergy).`,
    `3) STRICT ANTI-KINGMAKING: NEVER accept or propose trades that help any opponent at >=7 VP (public or estimated with hidden VP cards), or let a 6 VP opponent jump to 7+ VP.`,
    `4) Protect hands >7 from 7-rolls, avoid aimless 4:1 trades, and maximize VP tempo (Cities, Settlements, Largest Army, Longest Road).`,
    `Respond ONLY with valid JSON matching the schema: {"choice": <integer index from OPTIONS>, "endTurnAfter": <boolean>, "banter": <short string>}.`,
    `Always choose a valid integer index from OPTIONS.`,
    banterRule,
  ].join(' ');

  const optionsText = menu
    .map((m) => `${m.index}: ${m.label}${m.index === algoOptionIndex ? '  <<< ALGO ENGINE TOP PICK' : ''}`)
    .join('\n');
  const userPrompt = [
    buildFullIntelligenceBriefing(state, botId, tracker, options.recentEvents),
    '',
    advice.briefing,
    ...(algoOptionIndex >= 0
      ? [`ALGO ENGINE MATCHED MENU OPTION: #${algoOptionIndex}${advice.isWinningLine ? ' (WINNING LINE!)' : ''}`]
      : []),
    '',
    `=== DECISION ===`,
    situationHeader,
    '',
    'OPTIONS:',
    optionsText,
  ].join('\n');

  return {
    tier,
    phase: state.phase,
    allowEndTurnAfter,
    options: menu,
    systemPrompt,
    userPrompt,
  };
}

function describeInjectedAlgoAction(state: ClientGameState, action: GameAction): string | null {
  const board = state.board;
  switch (action.type) {
    case 'placeSetupSettlement':
      return `Settlement @ ${action.vertexId}: ${describeVertex(board, action.vertexId)}`;
    case 'placeSetupRoad':
      return `Road @ ${action.edgeId}`;
    case 'buildCity':
      return `Build City @ ${action.vertexId} (${describeVertex(board, action.vertexId)}) [+1 VP]`;
    case 'buildSettlement':
      return `Build Settlement @ ${action.vertexId} (${describeVertex(board, action.vertexId)}) [+1 VP]`;
    case 'buildRoad':
      return `Build Road @ ${action.edgeId}`;
    case 'placeFreeRoad':
      return `Free Road @ ${action.edgeId}`;
    case 'moveRobber':
      return `Robber -> ${action.hexId}`;
    case 'discardCards':
      return `Discard: ${formatResourceCounts(action.resources)}`;
    case 'maritimeTrade':
      return `Bank Trade ${action.giveAmount} ${RESOURCE_LABEL[action.giveResource]} -> 1 ${RESOURCE_LABEL[action.getResource]}`;
    case 'offerTrade': {
      const targetStr = action.toPlayerIds
        ? action.toPlayerIds.map((id) => state.players[id]?.name ?? id).join(', ')
        : 'Table';
      return `Offer Trade to ${targetStr}: Give [${formatResourceCounts(action.give)}] -> Ask [${formatResourceCounts(action.get)}]`;
    }
    case 'playYearOfPlenty':
      return `Play Year of Plenty -> take ${action.resources.map((r) => RESOURCE_LABEL[r]).join(' + ')}`;
    default:
      return null;
  }
}
