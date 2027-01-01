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
  BoardData,
  ClientGameState,
  GameAction,
  GamePhase,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  computeLongestRoadAfterEdge,
  computeProductionProfile,
  computePublicVPFromClient,
  computeSelfTotalVP,
  getNeededResourcesForCost,
  getVertexHarbor,
  getVertexInfo,
} from './scoring.js';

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
}

const RESOURCE_LABEL: Record<Resource, string> = {
  lumber: 'Wood',
  brick: 'Brick',
  wool: 'Sheep',
  grain: 'Wheat',
  ore: 'Ore',
};

function formatResourceCounts(counts: Partial<ResourceCounts>): string {
  const parts: string[] = [];
  for (const r of RESOURCES) {
    const amt = counts[r] ?? 0;
    if (amt > 0) parts.push(`${amt} ${RESOURCE_LABEL[r]}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

function describeVertex(board: BoardData, vertexId: string): string {
  const info = getVertexInfo(board, vertexId);
  const hexParts: string[] = [];
  for (const hId of board.vertexToHexes[vertexId] ?? []) {
    const h = board.hexes[hId];
    if (!h) continue;
    const res = TERRAIN_TO_RESOURCE[h.terrain];
    if (!res || !h.numberToken) continue;
    const pips = PIPS_BY_NUMBER[h.numberToken] ?? 0;
    hexParts.push(`${h.numberToken}-${RESOURCE_LABEL[res]}(${pips}p)`);
  }
  const harbor = info.harbor
    ? info.harbor === 'generic'
      ? '3:1 Port'
      : `2:1 ${RESOURCE_LABEL[info.harbor]} Port`
    : null;
  const base = `${info.totalPips}p [${hexParts.join(', ') || 'desert/coast'}]`;
  return harbor ? `${base} + ${harbor}` : base;
}

function describeTwoHopTargets(
  board: BoardData,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  edgeId: string,
  fromVertexId?: string | null,
): string {
  const pair = board.edgeToVertices[edgeId];
  if (!pair) return '';
  const endpoints = fromVertexId ? pair.filter((v) => v !== fromVertexId) : pair;
  const found: Array<{ v: string; pips: number; harbor: string | null }> = [];
  const seen = new Set<string>();

  for (const ep of endpoints) {
    if (isDistanceRuleSatisfied(board, occupiedVerts, ep) && !seen.has(ep)) {
      seen.add(ep);
      const info = getVertexInfo(board, ep);
      found.push({
        v: ep,
        pips: info.totalPips,
        harbor: info.harbor
          ? info.harbor === 'generic'
            ? '3:1'
            : `2:1 ${RESOURCE_LABEL[info.harbor]}`
          : null,
      });
    }
    for (const nextV of board.vertexToVertices[ep] ?? []) {
      if (nextV === fromVertexId || seen.has(nextV)) continue;
      seen.add(nextV);
      if (!isDistanceRuleSatisfied(board, occupiedVerts, nextV)) continue;
      const info = getVertexInfo(board, nextV);
      found.push({
        v: nextV,
        pips: info.totalPips,
        harbor: info.harbor
          ? info.harbor === 'generic'
            ? '3:1'
            : `2:1 ${RESOURCE_LABEL[info.harbor]}`
          : null,
      });
    }
  }

  found.sort((a, b) => b.pips - a.pips);
  const top = found.slice(0, 2);
  if (top.length === 0) return 'no immediate open spot';
  return top
    .map((t) => `${t.v}(${t.pips}p${t.harbor ? `, ${t.harbor} port` : ''})`)
    .join(' / ');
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

  // Helper: preserve a target goal bundle as much as possible, discard surplus by priority order
  const buildKeeping = (keepGoal: Partial<ResourceCounts>, dropOrder: readonly Resource[]) => {
    const rem = { ...hand };
    const drop: Partial<ResourceCounts> = {};
    let left = required;

    // 1st pass: drop cards above keepGoal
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
    // 2nd pass: drop remaining cards by dropOrder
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

  // Orderings: trim most abundant first, plus goal-preserving variants
  const byAbundance = [...RESOURCES].sort((a, b) => hand[b] - hand[a]);
  buildKeeping({}, byAbundance);
  buildKeeping(BUILDING_COSTS.city, ['wool', 'lumber', 'brick', 'grain', 'ore']);
  buildKeeping(BUILDING_COSTS.settlement, ['ore', 'wool', 'lumber', 'brick', 'grain']);
  buildKeeping(BUILDING_COSTS.devCard, ['brick', 'lumber', 'wool', 'grain', 'ore']);
  buildKeeping(BUILDING_COSTS.road, ['wool', 'ore', 'grain', 'lumber', 'brick']);
  buildKeeping({ ore: 2, grain: 2 }, byAbundance);
  buildKeeping({ lumber: 1, brick: 1, grain: 1, wool: 1 }, byAbundance);

  // Balanced trim (spread discards evenly across resources held)
  {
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
  }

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

  // 1. Always collect pending claims without wasting an LLM call
  if (sumResources(self.pendingClaims) > 0) {
    return { type: 'claimAll' };
  }

  // 2. Discard phase: if only 1 resource type is held, the discard is uniquely forced!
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

  // 3. Incoming trade offer: auto-decline if literally unaffordable!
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

  // 4. Order roll is always a forced roll
  if (state.phase === 'order_roll') {
    return { type: 'rollDice' };
  }

  const synth = clientStateToRuleState(state);

  // 5. Setup: forced only if literally 1 legal spot/edge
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

  // 6. Roll phase: forced roll if no playable Knight
  if (state.phase === 'roll') {
    const hasPlayableKnight =
      !self.playedDevThisTurn &&
      self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < state.turnNumber);
    if (!hasPlayableKnight) return { type: 'rollDice' };
    return null;
  }

  // 7. Robber steal: forced if only 1 candidate
  if (state.phase === 'robber_steal') {
    if (state.robberCandidates.length === 1) {
      return { type: 'stealCard', victimId: state.robberCandidates[0] };
    }
    return null;
  }

  // 8. Road building: forced if only 1 legal edge
  if (state.phase === 'road_building') {
    const edges = getLegalRoadEdges(synth, botId);
    if (edges.length === 1) return { type: 'placeFreeRoad', edgeId: edges[0] };
    return null;
  }

  // 9. Main / SBP: if literally only endTurn / passSbp is available, skip LLM!
  if (state.phase === 'main' || state.phase === 'sbp') {
    const menu = buildMainOrSbpMenu(state, botId, options);
    if (menu.length === 1 && menu[0].isEndAction) {
      return menu[0].actions[0];
    }
  }

  return null;
}

function buildMainOrSbpMenu(
  state: ClientGameState,
  botId: string,
  options: LlmMenuOptions,
): LlmMenuOption[] {
  const self = state.self;
  if (!self) return [];
  const isMain = state.phase === 'main';
  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);
  const board = state.board;
  const items: Array<{ label: string; actions: GameAction[]; isEndAction?: boolean }> = [];

  // 1. Build City
  const legalCities = getLegalCityVertices(synth, botId);
  if (legalCities.length > 0 && hasResources(self.resources, BUILDING_COSTS.city)) {
    const sorted = [...legalCities].sort(
      (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
    );
    for (const v of sorted.slice(0, 4)) {
      items.push({
        label: `Build City @ ${v} (${describeVertex(board, v)}) [+1 VP, 2x yield]`,
        actions: [{ type: 'buildCity', vertexId: v }],
      });
    }
  }

  // 2. Build Settlement
  const legalSets = getLegalSettlementVertices(synth, botId, false);
  if (legalSets.length > 0 && hasResources(self.resources, BUILDING_COSTS.settlement)) {
    const sorted = [...legalSets].sort(
      (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
    );
    for (const v of sorted.slice(0, 5)) {
      items.push({
        label: `Build Settlement @ ${v} (${describeVertex(board, v)}) [+1 VP]`,
        actions: [{ type: 'buildSettlement', vertexId: v }],
      });
    }
  }

  // 3. Build Road
  const legalRoads = getLegalRoadEdges(synth, botId);
  if (
    legalRoads.length > 0 &&
    self.pieces.roads.length < PIECE_LIMITS.roads &&
    hasResources(self.resources, BUILDING_COSTS.road)
  ) {
    const scoredRoads = legalRoads
      .map((e) => {
        const lr = computeLongestRoadAfterEdge(state, botId, e);
        const pair = board.edgeToVertices[e] ?? [];
        let opensBestPips = 0;
        for (const ep of pair) {
          if (isDistanceRuleSatisfied(board, occupiedVerts, ep)) {
            opensBestPips = Math.max(opensBestPips, getVertexInfo(board, ep).totalPips);
          }
        }
        return { e, lr, score: (lr.takesLongestRoad ? 50 : 0) + (lr.after - lr.before) * 4 + opensBestPips };
      })
      .sort((a, b) => b.score - a.score);

    for (const r of scoredRoads.slice(0, 5)) {
      const lrTag = r.lr.takesLongestRoad
        ? ' [CLAIMS LONGEST ROAD +2 VP!]'
        : r.lr.after > r.lr.before
          ? ` [Road len ${r.lr.before}->${r.lr.after}]`
          : '';
      items.push({
        label: `Build Road @ ${r.e} -> ${describeTwoHopTargets(board, occupiedVerts, r.e)}${lrTag}`,
        actions: [{ type: 'buildRoad', edgeId: r.e }],
      });
    }
  }

  // 4. Buy Dev Card
  if (state.devDeckCount > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
    items.push({
      label: `Buy Development Card (costs 1 Ore, 1 Wheat, 1 Sheep; ${state.devDeckCount} left in deck)`,
      actions: [{ type: 'buyDevCard' }],
    });
  }

  // 5. Play Dev Cards
  const canPlayDev = isMain || state.settings.sbpAllowPlayDevCards;
  if (canPlayDev && !self.playedDevThisTurn) {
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
    if (playableTypes.has('roadBuilding') && legalRoads.length > 0 && self.pieces.roads.length < PIECE_LIMITS.roads) {
      items.push({
        label: `Play Road Building (place up to 2 free roads)`,
        actions: [{ type: 'playRoadBuilding' }],
      });
    }
    if (playableTypes.has('yearOfPlenty')) {
      const avail = RESOURCES.filter((r) => state.bank[r] > 0);
      if (avail.length > 0) {
        const yopPairs: Array<[Resource, Resource]> = [];
        const addPair = (a: Resource, b: Resource) => {
          if (state.bank[a] < (a === b ? 2 : 1) || state.bank[b] < 1) return;
          const key = [a, b].sort().join('+');
          if (!yopPairs.some((p) => [...p].sort().join('+') === key)) {
            yopPairs.push([a, b]);
          }
        };
        // Smart goal-completing pairs
        for (const cost of [BUILDING_COSTS.city, BUILDING_COSTS.settlement, BUILDING_COSTS.road, BUILDING_COSTS.devCard]) {
          const miss = getNeededResourcesForCost(self.resources, cost);
          if (miss.length === 2) addPair(miss[0], miss[1]);
          else if (miss.length === 1) addPair(miss[0], 'ore');
        }
        addPair('ore', 'grain');
        addPair('lumber', 'brick');
        for (const [a, b] of yopPairs.slice(0, 4)) {
          items.push({
            label: `Play Year of Plenty -> take ${RESOURCE_LABEL[a]} + ${RESOURCE_LABEL[b]}`,
            actions: [{ type: 'playYearOfPlenty', resources: [a, b] }],
          });
        }
      }
    }
    if (playableTypes.has('monopoly')) {
      for (const r of RESOURCES) {
        items.push({
          label: `Play Monopoly on ${RESOURCE_LABEL[r]} (bank has ${state.bank[r]} left)`,
          actions: [{ type: 'playMonopoly', resource: r }],
        });
      }
    }
  }

  // 6. 2-Step Compound Macros (Maritime Trade -> Immediate Build!) + Standalone Maritime Trades
  const canMaritime = isMain || state.settings.sbpAllowMaritime;
  if (canMaritime) {
    const rates = getMaritimeRates(synth, botId);
    const tradableGive = RESOURCES.filter((r) => self.resources[r] >= rates[r]);
    const macroKeys = new Set<string>();

    for (const giveRes of tradableGive) {
      const rate = rates[giveRes];
      const afterSpend = { ...self.resources, [giveRes]: self.resources[giveRes] - rate };

      // Check each build goal that becomes affordable after 1 maritime trade
      const checkMacroGoal = (
        goalName: string,
        cost: Partial<ResourceCounts>,
        makeBuildAction: () => GameAction | null,
      ) => {
        const miss = getNeededResourcesForCost(afterSpend, cost);
        if (miss.length !== 1) return;
        const wantRes = miss[0];
        if (wantRes === giveRes || state.bank[wantRes] <= 0) return;
        const buildAction = makeBuildAction();
        if (!buildAction) return;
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

      if (legalCities.length > 0) {
        const bestCity = [...legalCities].sort(
          (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
        )[0];
        checkMacroGoal(`Build City @ ${bestCity}`, BUILDING_COSTS.city, () => ({
          type: 'buildCity',
          vertexId: bestCity,
        }));
      }
      if (legalSets.length > 0) {
        const bestSet = [...legalSets].sort(
          (a, b) => getVertexInfo(board, b).totalPips - getVertexInfo(board, a).totalPips,
        )[0];
        checkMacroGoal(`Build Settlement @ ${bestSet}`, BUILDING_COSTS.settlement, () => ({
          type: 'buildSettlement',
          vertexId: bestSet,
        }));
      }
      if (legalRoads.length > 0 && self.pieces.roads.length < PIECE_LIMITS.roads) {
        checkMacroGoal(`Build Road @ ${legalRoads[0]}`, BUILDING_COSTS.road, () => ({
          type: 'buildRoad',
          edgeId: legalRoads[0],
        }));
      }
      if (state.devDeckCount > 0) {
        checkMacroGoal('Buy Dev Card', BUILDING_COSTS.devCard, () => ({ type: 'buyDevCard' }));
      }
    }

    // Add standalone maritime trades only if hand > 7 (trim risk) or no macro covered a needed resource
    const handCount = sumResources(self.resources);
    if (tradableGive.length > 0 && (handCount > 7 || macroKeys.size === 0)) {
      let addedStandalone = 0;
      for (const giveRes of tradableGive) {
        const rate = rates[giveRes];
        const wants = RESOURCES.filter((r) => r !== giveRes && state.bank[r] > 0);
        // Prioritize resources we hold 0 of or need for cities/settlements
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

  // 7. Outgoing Player Trade Offers (main phase only, max 1 offer/turn, skip opponents at 7+ VP!)
  if (
    isMain &&
    (options.tradesOfferedThisTurn ?? 0) === 0 &&
    sumResources(self.resources) >= 2
  ) {
    const eligibleTargets = state.turnOrder.filter((id) => {
      if (id === botId) return false;
      const p = state.players[id];
      return p && p.resourceCount > 0 && computePublicVPFromClient(state, id) < 7;
    });

    if (eligibleTargets.length > 0) {
      const surplus = [...RESOURCES]
        .filter((r) => self.resources[r] >= 1)
        .sort((a, b) => self.resources[b] - self.resources[a]);
      const neededSet = new Set<Resource>();
      for (const cost of [BUILDING_COSTS.city, BUILDING_COSTS.settlement, BUILDING_COSTS.devCard, BUILDING_COSTS.road]) {
        const miss = getNeededResourcesForCost(self.resources, cost);
        if (miss.length === 1) neededSet.add(miss[0]);
      }

      let addedTrades = 0;
      for (const want of neededSet) {
        const give = surplus.find((r) => r !== want && self.resources[r] >= 2) ?? surplus.find((r) => r !== want);
        if (!give || addedTrades >= 3) continue;
        items.push({
          label: `Offer 1:1 Player Trade: Give 1 ${RESOURCE_LABEL[give]} -> Ask 1 ${RESOURCE_LABEL[want]}`,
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
    }
  }

  // 8. End Turn / Pass SBP (always available as final option)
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

function buildBoardSummary(state: ClientGameState, botId: string): string {
  const self = state.self!;
  const board = state.board;
  const myProfile = computeProductionProfile(board, self.pieces, state.robberHexId);
  const myVP = computeSelfTotalVP(state);
  const hiddenVP = self.devCards.filter((c) => c.type === 'vp').length;
  const synth = clientStateToRuleState(state);
  const rates = getMaritimeRates(synth, botId);

  const oppLines = state.turnOrder
    .filter((id) => id !== botId)
    .map((id) => {
      const p = state.players[id];
      if (!p) return '';
      const vp = computePublicVPFromClient(state, id);
      const tags: string[] = [];
      if (state.longestRoadHolder === id) tags.push(`LR(${state.longestRoadLength})`);
      if (state.largestArmyHolder === id) tags.push(`LA(${state.largestArmyCount})`);
      return `- ${p.name}: ${vp} public VP | ${p.resourceCount} cards | ${p.devCardCount} unplayed devs | ${p.playedKnights} knights | ${p.pieces.settlements.length}S/${p.pieces.cities.length}C/${p.pieces.roads.length}R${tags.length ? ` [${tags.join(', ')}]` : ''}`;
    })
    .filter(Boolean);

  const unplayedDevs = self.devCards
    .map((c) => `${c.type}${c.boughtTurn >= state.turnNumber && c.type !== 'vp' ? '(new)' : ''}`)
    .join(', ');

  const prodStr = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${myProfile.pipsByResource[r]}p`).join(' ');
  const rateStr = RESOURCES.filter((r) => rates[r] < 4)
    .map((r) => `${RESOURCE_LABEL[r]} ${rates[r]}:1`)
    .join(', ');

  return [
    `TURN ${state.turnNumber} | PHASE: ${state.phase} | TARGET VP: ${state.settings.targetVP} | PLAYERS: ${state.turnOrder.length}`,
    `YOU (${self.name}): ${myVP} total VP (${hiddenVP} hidden VP cards) | Pieces: ${self.pieces.settlements.length}S/${self.pieces.cities.length}C/${self.pieces.roads.length}R | Played Knights: ${self.playedKnights}`,
    `YOUR HAND (${sumResources(self.resources)} cards): ${formatResourceCounts(self.resources)}`,
    `YOUR PRODUCTION (${myProfile.totalPips}p total): ${prodStr}${rateStr ? ` | Ports: ${rateStr}` : ''}`,
    `YOUR DEV CARDS: ${unplayedDevs || 'none'}${self.playedDevThisTurn ? ' (already played dev this turn)' : ''}`,
    `OPPONENTS:\n${oppLines.join('\n')}`,
  ].join('\n');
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

  let menu: LlmMenuOption[] = [];
  let situationHeader = '';
  let allowEndTurnAfter = false;

  // 1. Discard phase
  if (state.phase === 'discard') {
    const req = state.discardRequired[botId];
    if (!req || req <= 0) return null;
    const combos = generateDiscardCandidates(self.resources, req);
    menu = combos.map((c, index) => ({
      index,
      label: `Discard: ${formatResourceCounts(c)}`,
      actions: [{ type: 'discardCards', resources: c }],
    }));
    situationHeader = `A 7 was rolled! You must discard exactly ${req} cards. Keep cards that build Cities, Settlements, or Dev Cards.`;
  }
  // 2. Incoming trade offer (main phase)
  else if (state.phase === 'main' && getIncomingTradeOffers(state, botId).length > 0) {
    const offer = getIncomingTradeOffers(state, botId)[0];
    const proposer = state.players[offer.fromPlayerId];
    const proposerVP = computePublicVPFromClient(state, offer.fromPlayerId);
    situationHeader = `INCOMING TRADE from ${proposer?.name ?? offer.fromPlayerId} (${proposerVP} public VP): They GIVE you [${formatResourceCounts(offer.give)}] and WANT [${formatResourceCounts(offer.get)}]. Never help a 7+ VP leader win!`;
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
      if (state.setup.step === 'settlement') {
        const legal = getLegalSettlementVertices(synth, botId, true);
        if (legal.length === 0) return null;
        // Diverse shortlist: top 12 by pips + up to 2 best 2:1 port spots
        const byPips = [...legal].sort((a, b) => {
          const ia = getVertexInfo(board, a);
          const ib = getVertexInfo(board, b);
          return ib.totalPips * 10 + ib.distinctResources.size - (ia.totalPips * 10 + ia.distinctResources.size);
        });
        const shortlist = byPips.slice(0, 12);
        const shortSet = new Set(shortlist);
        for (const v of legal) {
          if (shortlist.length >= 14) break;
          const h = getVertexHarbor(board, v);
          if (h && h !== 'generic' && !shortSet.has(v)) {
            shortSet.add(v);
            shortlist.push(v);
          }
        }

        const seatIdx = state.turnOrder.indexOf(botId);
        const round = state.setup.round;
        situationHeader = `SETUP ROUND ${round} (Seat ${seatIdx + 1} of ${state.turnOrder.length}). ${round === 1 ? 'Pick your opening settlement: prioritize high pips, resource synergy (Ore+Wheat+Sheep OR Wood+Brick), scarce resources, and port corridors.' : 'Pick your 2nd settlement (grants starting resources!): complement Round 1 production, cover missing key resources (especially Wheat/Ore), and consider strong starting-hand tempo.'}`;
        menu = shortlist.map((v, index) => ({
          index,
          label: `Settlement @ ${v}: ${describeVertex(board, v)}`,
          actions: [{ type: 'placeSetupSettlement', vertexId: v }],
        }));
      } else {
        const fromV = state.setup.lastSettlementVertexId;
        const legalRoads = getLegalRoadEdges(synth, botId, fromV);
        if (legalRoads.length === 0) return null;
        situationHeader = `SETUP ROAD from ${fromV ?? 'settlement'}: Point toward high-pip expansion spots or a useful port, avoiding dead ends.`;
        menu = legalRoads.map((e, index) => ({
          index,
          label: `Road @ ${e} -> reaches ${describeTwoHopTargets(board, occupiedVerts, e, fromV)}`,
          actions: [{ type: 'placeSetupRoad', edgeId: e }],
        }));
      }
    } else if (state.phase === 'roll') {
      situationHeader = `PRE-ROLL DECISION: You have a playable Knight. Play it before rolling if the robber blocks your key hexes or to claim Largest Army; otherwise roll first.`;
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
              oppScore += (vp + 1) * (pips + 1) * mult + (p && p.resourceCount > 0 ? 15 : 0);
              oppDesc.push(`${p?.name ?? occ.playerId}(${vp}VP,${occ.kind},${p?.resourceCount ?? 0}c)`);
            }
          }
          return { hId, res, num: hex.numberToken, pips, touchesSelf, oppScore, oppDesc };
        })
        .filter((x) => !x.touchesSelf && x.oppDesc.length > 0)
        .sort((a, b) => b.oppScore - a.oppScore);

      const chosenHexes = hexEntries.slice(0, 12);
      if (chosenHexes.length === 0) {
        const fallbackHex = board.hexOrder.find((h) => h !== state.robberHexId) ?? board.hexOrder[0];
        menu = [{ index: 0, label: `Move Robber -> ${fallbackHex}`, actions: [{ type: 'moveRobber', hexId: fallbackHex }] }];
      } else {
        menu = chosenHexes.map((x, index) => ({
          index,
          label: `Robber -> ${x.hId} (${x.num ?? '-'}-${x.res ? RESOURCE_LABEL[x.res] : 'Desert'}, ${x.pips}p) | Hits: ${x.oppDesc.join(', ')}`,
          actions: [{ type: 'moveRobber', hexId: x.hId }],
        }));
      }
      situationHeader = `ROBBER MOVE: Block the biggest leader's strongest Ore/Wheat/high-pip hex (and steal a card!).`;
    } else if (state.phase === 'robber_steal') {
      situationHeader = `ROBBER STEAL: Pick which opponent to steal 1 random card from.`;
      menu = state.robberCandidates.map((oppId, index) => {
        const p = state.players[oppId];
        const vp = computePublicVPFromClient(state, oppId);
        return {
          index,
          label: `Steal from ${p?.name ?? oppId} (${vp} public VP, ${p?.resourceCount ?? 0} cards)`,
          actions: [{ type: 'stealCard', victimId: oppId }],
        };
      });
    } else if (state.phase === 'road_building') {
      const legalRoads = getLegalRoadEdges(synth, botId);
      if (legalRoads.length === 0) return null;
      const sorted = legalRoads
        .map((e) => {
          const lr = computeLongestRoadAfterEdge(state, botId, e);
          return { e, lr, score: (lr.takesLongestRoad ? 50 : 0) + (lr.after - lr.before) * 5 };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 10);
      situationHeader = `FREE ROAD (${state.roadBuildingRemaining} left): Choose best road edge for expansion or Longest Road.`;
      menu = sorted.map((r, index) => ({
        index,
        label: `Free Road @ ${r.e} -> ${describeTwoHopTargets(board, occupiedVerts, r.e)}${r.lr.takesLongestRoad ? ' [LONGEST ROAD +2 VP!]' : ''}`,
        actions: [{ type: 'placeFreeRoad', edgeId: r.e }],
      }));
    } else if (state.phase === 'main' || state.phase === 'sbp') {
      menu = buildMainOrSbpMenu(state, botId, options);
      allowEndTurnAfter = true;
      situationHeader =
        state.phase === 'main'
          ? `MAIN TURN: Pick the best move (or 2-step MACRO). Set "endTurnAfter": true if you will have no further useful moves after this action so we save time.`
          : `SPECIAL BUILDING PHASE: Build/buy if strong, otherwise pass.`;
    }
  }

  if (menu.length === 0) return null;

  const banterRule = options.allowBanter
    ? `Optionally include a witty 1-line "banter" (<= 90 chars) for table chat — NEVER mention your exact hand resources, hidden VP cards, or private dev cards in banter!`
    : `Set "banter" to "".`;

  const systemPrompt = [
    `You are a Grandmaster Settlers of Catan player competing to win (first to ${state.settings.targetVP} VP).`,
    `Think strategically: maximize VP tempo (Cities, Settlements, Largest Army, Longest Road), deny leaders at 7+ VP, avoid aimless 4:1 trades, and protect high-value cards from 7-rolls.`,
    `Respond ONLY with valid JSON matching the schema: {"choice": <integer index from OPTIONS>, "endTurnAfter": <boolean>, "banter": <short string>}.`,
    `Always choose a valid integer index from OPTIONS.`,
    banterRule,
  ].join(' ');

  const optionsText = menu.map((m) => `${m.index}: ${m.label}`).join('\n');
  const userPrompt = [
    buildBoardSummary(state, botId),
    '',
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
