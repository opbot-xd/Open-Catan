import {
  BUILDING_COSTS,
  PIECE_LIMITS,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { computePlayerLongestRoad } from '../rules/longestRoad.js';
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
  GameEvent,
  GamePhase,
  HarborType,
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
import { analyzeBoardForSetup, classifyDraftSeat } from './setup.js';
import {
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getOpponentMaxPossibleVP,
  getOpponentUrgentNeeds,
  getStealDistribution,
  getUnseenDevCounts,
  type CardTrackerState,
} from './tracker.js';
import { isOpponentUnderTradeEmbargo } from './trading.js';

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

const RESOURCE_LABEL: Record<Resource, string> = {
  lumber: 'Wood',
  brick: 'Brick',
  wool: 'Sheep',
  grain: 'Wheat',
  ore: 'Ore',
};

function formatHarborLabel(harbor: HarborType): string {
  return harbor === 'generic' ? '3:1 Port' : `2:1 ${RESOURCE_LABEL[harbor]} Port`;
}

function formatResourceCounts(counts: Partial<ResourceCounts>): string {
  const parts: string[] = [];
  for (const r of RESOURCES) {
    const amt = counts[r] ?? 0;
    if (amt > 0) parts.push(`${amt} ${RESOURCE_LABEL[r]}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

function getTwoHopVertices(board: BoardData, startVertexId: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v1 of board.vertexToVertices[startVertexId] ?? []) {
    for (const v2 of board.vertexToVertices[v1] ?? []) {
      if (v2 === startVertexId || seen.has(v2)) continue;
      seen.add(v2);
      out.push(v2);
    }
  }
  return out;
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
  const harbor = info.harbor ? formatHarborLabel(info.harbor) : null;
  const base = `${info.totalPips}p [${hexParts.join(', ') || 'desert/coast'}]`;
  return harbor ? `${base} + ${harbor}` : base;
}

function describeTwoHopPortsFromVertex(
  board: BoardData,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  vertexId: string,
): string {
  const ports = new Set<string>();
  for (const v2 of getTwoHopVertices(board, vertexId)) {
    if (!isDistanceRuleSatisfied(board, occupiedVerts, v2)) continue;
    const h = getVertexHarbor(board, v2);
    if (h) ports.add(formatHarborLabel(h));
  }
  return ports.size > 0 ? ` | 2-hop ports: ${[...ports].join(', ')}` : '';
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
        harbor: info.harbor ? formatHarborLabel(info.harbor) : null,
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
        harbor: info.harbor ? formatHarborLabel(info.harbor) : null,
      });
    }
  }

  found.sort((a, b) => b.pips - a.pips);
  const top = found.slice(0, 2);
  if (top.length === 0) return 'no immediate open spot';
  return top
    .map((t) => `${t.v}(${t.pips}p${t.harbor ? `, ${t.harbor}` : ''})`)
    .join(' / ');
}

/**
 * Formats a strictly REDACTED GameEvent into a compact 1-line summary for an LLM bot's
 * recent table-history context (never reveals hidden info).
 */
export function formatRedactedEventForLlm(
  ev: GameEvent,
  state: ClientGameState,
  botId: string,
): string | null {
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const t = `T${state.turnNumber}`;

  switch (ev.type) {
    case 'diceRolled':
      return `${t}: ${nameOf(ev.roll.rollerId)} rolled ${ev.roll.total} (${ev.roll.d1}+${ev.roll.d2})`;
    case 'setupSettlementPlaced':
      return `${t}: ${nameOf(ev.playerId)} settled ${ev.vertexId}${ev.granted ? ` (+${formatResourceCounts(ev.granted)})` : ''}`;
    case 'settlementBuilt':
      return `${t}: ${nameOf(ev.playerId)} built Settlement @ ${ev.vertexId}`;
    case 'cityBuilt':
      return `${t}: ${nameOf(ev.playerId)} upgraded City @ ${ev.vertexId}`;
    case 'roadBuilt':
      return `${t}: ${nameOf(ev.playerId)} built ${ev.free ? 'free ' : ''}Road @ ${ev.edgeId}`;
    case 'devCardBought':
      return `${t}: ${nameOf(ev.playerId)} bought a Dev Card`;
    case 'devCardPlayed':
      return `${t}: ${nameOf(ev.playerId)} played ${ev.cardType}`;
    case 'monopolyClaimed':
      return `${t}: ${nameOf(ev.playerId)} played Monopoly on ${RESOURCE_LABEL[ev.resource]} (took ${ev.totalTaken})`;
    case 'yearOfPlentyTaken':
      return `${t}: ${nameOf(ev.playerId)} took ${ev.resources.map((r) => RESOURCE_LABEL[r]).join(' + ')} (YoP)`;
    case 'maritimeTraded':
      return `${t}: ${nameOf(ev.playerId)} bank-traded ${ev.giveAmount} ${RESOURCE_LABEL[ev.giveResource]} -> 1 ${RESOURCE_LABEL[ev.getResource]}`;
    case 'tradeOffered':
      return `${t}: ${nameOf(ev.offer.fromPlayerId)} offered [${formatResourceCounts(ev.offer.give)}] for [${formatResourceCounts(ev.offer.get)}]`;
    case 'tradeAccepted':
      return `${t}: ${nameOf(ev.toPlayerId)} accepted trade from ${nameOf(ev.fromPlayerId)}`;
    case 'robberMoved': {
      const hex = state.board.hexes[ev.hexId];
      const res = hex ? TERRAIN_TO_RESOURCE[hex.terrain] : null;
      const num = hex?.numberToken ?? '-';
      return `${t}: ${nameOf(ev.playerId)} moved Robber -> ${ev.hexId} (${num}-${res ? RESOURCE_LABEL[res] : 'Desert'})`;
    }
    case 'cardStolen':
      return `${t}: ${nameOf(ev.thiefId)} stole 1 card${ev.resource ? ` (${RESOURCE_LABEL[ev.resource]})` : ''} from ${nameOf(ev.victimId)}`;
    case 'cardsDiscarded':
      return `${t}: ${nameOf(ev.playerId)} discarded ${ev.count} cards`;
    case 'longestRoadChanged':
      return `${t}: Longest Road -> ${ev.holderId ? nameOf(ev.holderId) : 'none'} (${ev.length})`;
    case 'largestArmyChanged':
      return `${t}: Largest Army -> ${ev.holderId ? nameOf(ev.holderId) : 'none'} (${ev.count})`;
    default:
      return null;
  }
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
  const tracker = options.tracker;
  const items: Array<{ label: string; actions: GameAction[]; isEndAction?: boolean }> = [];

  // 1. Build City
  const legalCities = getLegalCityVertices(synth, botId);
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

  // 2. Build Settlement
  const legalSets = getLegalSettlementVertices(synth, botId, false);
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
        let opensPort = false;
        for (const ep of pair) {
          if (isDistanceRuleSatisfied(board, occupiedVerts, ep)) {
            const info = getVertexInfo(board, ep);
            opensBestPips = Math.max(opensBestPips, info.totalPips);
            if (info.harbor) opensPort = true;
          }
        }
        return {
          e,
          lr,
          score:
            (lr.takesLongestRoad ? 50 : 0) +
            (lr.after - lr.before) * 4 +
            opensBestPips +
            (opensPort ? 4 : 0),
        };
      })
      .sort((a, b) => b.score - a.score);

    for (const r of scoredRoads.slice(0, 6)) {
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

  // 4. Buy Dev Card (with unseen VP/Knight odds!)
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

  // 6. 2-Step Compound Macros (Maritime Trade -> Immediate Build!) + Standalone Maritime Trades
  const canMaritime = isMain || state.settings.sbpAllowMaritime;
  if (canMaritime) {
    const rates = getMaritimeRates(synth, botId);
    const tradableGive = RESOURCES.filter((r) => self.resources[r] >= rates[r]);
    const macroKeys = new Set<string>();

    for (const giveRes of tradableGive) {
      const rate = rates[giveRes];
      const afterSpend = { ...self.resources, [giveRes]: self.resources[giveRes] - rate };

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

  // 7. Tracker-Aware Outgoing Player Trade Offers (main phase only, max 1 offer/turn, embargo 7+ VP!)
  if (
    isMain &&
    (options.tradesOfferedThisTurn ?? 0) === 0 &&
    sumResources(self.resources) >= 2
  ) {
    const eligibleTargets = state.turnOrder.filter((id) => {
      if (id === botId) return false;
      const p = state.players[id];
      return p && p.resourceCount > 0 && !isOpponentUnderTradeEmbargo(state, id, tracker);
    });

    if (eligibleTargets.length > 0) {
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
      if (legalRoads.length > 0) addNeeded(BUILDING_COSTS.road, 'Road');

      let addedTrades = 0;
      for (const { res: want, reason } of neededGoals) {
        if (addedTrades >= 5) break;
        const give =
          surplus.find((r) => r !== want && self.resources[r] >= 2) ??
          surplus.find((r) => r !== want);
        if (!give) continue;

        // If tracker identifies a specific opponent likely holding `want`, offer a laser-targeted 1:1!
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

        // Also offer table-wide (all non-embargoed players)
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

        // If we have abundant surplus (>= 3) and want a critical City/Settlement card, allow a 2:1 sweet offer!
        if (
          addedTrades < 5 &&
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
  }

  // 8. End Turn / Pass SBP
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

function buildHarborIntelLines(
  state: ClientGameState,
  botId: string,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): string[] {
  const board = state.board;
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const lines: string[] = [];

  for (const h of board.harbors) {
    const owners = new Set<string>();
    const nearby = new Set<string>();
    let anyOpen = false;

    for (const pv of [h.v1, h.v2]) {
      const occ = occupiedVerts.get(pv);
      if (occ) {
        owners.add(nameOf(occ.playerId));
      } else if (isDistanceRuleSatisfied(board, occupiedVerts, pv)) {
        anyOpen = true;
        for (const nv of getTwoHopVertices(board, pv)) {
          const nOcc = occupiedVerts.get(nv);
          if (nOcc) nearby.add(nameOf(nOcc.playerId));
        }
      }
    }

    const status =
      owners.size > 0
        ? `OWNED by ${[...owners].join(', ')}`
        : anyOpen
          ? `OPEN${nearby.size > 0 ? ` (2-hop nearby: ${[...nearby].join(', ')})` : ''}`
          : 'BLOCKED';
    lines.push(`- ${formatHarborLabel(h.type)} (${h.v1}/${h.v2}): ${status}`);
  }
  return lines;
}

function buildBoardMapLines(
  state: ClientGameState,
  botId: string,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): string[] {
  const board = state.board;
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const lines: string[] = [];

  for (const hId of board.hexOrder) {
    const h = board.hexes[hId];
    if (!h) continue;
    const res = TERRAIN_TO_RESOURCE[h.terrain];
    const pips = h.numberToken ? (PIPS_BY_NUMBER[h.numberToken] ?? 0) : 0;
    const robberTag = hId === state.robberHexId ? ' [ROBBER]' : '';
    const occupants: string[] = [];
    for (const v of board.hexToVertices[hId] ?? []) {
      const occ = occupiedVerts.get(v);
      if (occ) {
        occupants.push(`${nameOf(occ.playerId)}(${occ.kind === 'city' ? 'C' : 'S'}@${v})`);
      }
    }
    const desc = res
      ? `${h.numberToken}-${RESOURCE_LABEL[res]}(${pips}p)`
      : 'Desert';
    lines.push(
      `- ${hId}: ${desc}${robberTag}${occupants.length > 0 ? ` | ${occupants.join(', ')}` : ''}`,
    );
  }
  return lines;
}

function buildFullIntelligenceBriefing(
  state: ClientGameState,
  botId: string,
  options: LlmMenuOptions,
): string {
  const self = state.self!;
  const board = state.board;
  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);
  const tracker = options.tracker;

  const myProfile = computeProductionProfile(board, self.pieces, state.robberHexId);
  const myVP = computeSelfTotalVP(state);
  const hiddenVP = self.devCards.filter((c) => c.type === 'vp').length;
  const rates = getMaritimeRates(synth, botId);
  const myRoadLen = computePlayerLongestRoad(board, synth.players, botId);
  const unseenDevs = getUnseenDevCounts(state, botId);
  const analysis = analyzeBoardForSetup(state);

  const bankStr = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${state.bank[r]}`).join(' ');
  const boardPipsStr = RESOURCES.map((r) => {
    const tag = analysis.bottleneckScore[r] >= 1.1 ? '!' : '';
    return `${RESOURCE_LABEL[r]}:${analysis.pipsByResource[r]}p${tag}`;
  }).join(' ');
  const unseenDevStr = `Kn:${unseenDevs.knight} VP:${unseenDevs.vp} RB:${unseenDevs.roadBuilding} YoP:${unseenDevs.yearOfPlenty} Mono:${unseenDevs.monopoly}`;

  const lrHolderName = state.longestRoadHolder
    ? state.longestRoadHolder === botId
      ? 'You'
      : (state.players[state.longestRoadHolder]?.name ?? state.longestRoadHolder)
    : 'None';
  const laHolderName = state.largestArmyHolder
    ? state.largestArmyHolder === botId
      ? 'You'
      : (state.players[state.largestArmyHolder]?.name ?? state.largestArmyHolder)
    : 'None';

  const handCount = sumResources(self.resources);
  const unplayedDevs = self.devCards
    .map((c) => `${c.type}${c.boughtTurn >= state.turnNumber && c.type !== 'vp' ? '(new)' : ''}`)
    .join(', ');
  const myProdStr = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${myProfile.pipsByResource[r]}p`).join(' ');
  const myPortsStr = RESOURCES.filter((r) => rates[r] < 4)
    .map((r) => `${RESOURCE_LABEL[r]} ${rates[r]}:1`)
    .join(', ');

  // Own immediate legal settlement spots (0 roads away)
  const myOpenSpots = getLegalSettlementVertices(synth, botId, false)
    .slice(0, 4)
    .map((v) => `${v}(${describeVertex(board, v)})`)
    .join('; ');

  // Detailed Opponent Dossier (100% public + CardTracker beliefs!)
  const oppBlocks = state.turnOrder
    .filter((id) => id !== botId)
    .map((id) => {
      const p = state.players[id];
      if (!p) return '';
      const pubVP = computePublicVPFromClient(state, id);
      const estHiddenVP = tracker ? estimateOpponentHiddenVP(tracker, state, id) : 0;
      const maxVP = getOpponentMaxPossibleVP(state, id, botId);
      const embargo = isOpponentUnderTradeEmbargo(state, id, tracker);
      const oppProfile = computeProductionProfile(board, p.pieces, state.robberHexId);
      const oppRates = getMaritimeRates(synth, id);
      const oppPorts = RESOURCES.filter((r) => oppRates[r] < 4)
        .map((r) => `${RESOURCE_LABEL[r]} ${oppRates[r]}:1`)
        .join(', ');

      const tags: string[] = [];
      if (state.longestRoadHolder === id) tags.push(`LR(${state.longestRoadLength})`);
      if (state.largestArmyHolder === id) tags.push(`LA(${state.largestArmyCount})`);
      if (embargo) tags.push('TRADE EMBARGO >=7VP!');

      const prodLine = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${oppProfile.pipsByResource[r]}p`).join(' ');
      const lines = [
        `- ${p.name}: ${pubVP} public VP${estHiddenVP > 0.15 ? ` (est ~${(pubVP + estHiddenVP).toFixed(1)}, max ${maxVP})` : ''} | ${p.resourceCount} cards | ${p.devCardCount} unplayed devs | ${p.playedKnights} knights | ${p.pieces.settlements.length}S/${p.pieces.cities.length}C/${p.pieces.roads.length}R${tags.length ? ` [${tags.join(', ')}]` : ''}`,
        `  Production (${oppProfile.totalPips}p): ${prodLine}${oppPorts ? ` | Ports: ${oppPorts}` : ''}`,
      ];

      if (tracker && p.resourceCount > 0) {
        const belief = tracker.beliefs[id];
        if (belief) {
          const estParts = RESOURCES.filter((r) => belief.expected[r] >= 0.15)
            .sort((a, b) => belief.expected[b] - belief.expected[a])
            .map((r) => {
              const minTag = belief.min[r] >= 1 ? ` [min ${belief.min[r]}]` : '';
              return `${RESOURCE_LABEL[r]}:${belief.expected[r].toFixed(1)}${minTag}`;
            });
          if (estParts.length > 0) {
            lines.push(`  CardTracker Est Hand: ${estParts.join(', ')}`);
          }
          const needs = getOpponentUrgentNeeds(tracker, state, id);
          const urgentParts = RESOURCES.filter((r) => needs[r] >= 0.5)
            .sort((a, b) => needs[b] - needs[a])
            .map((r) => RESOURCE_LABEL[r]);
          if (urgentParts.length > 0) {
            lines.push(`  Urgent Needs (avoid trading / block with robber): ${urgentParts.join(', ')}`);
          }
        }
      }
      return lines.join('\n');
    })
    .filter(Boolean);

  const harborLines = buildHarborIntelLines(state, botId, occupiedVerts);
  const hexLines = buildBoardMapLines(state, botId, occupiedVerts);

  const sections: string[] = [
    `=== GAME OVERVIEW ===`,
    `TURN ${state.turnNumber} | PHASE: ${state.phase} | TARGET VP: ${state.settings.targetVP} | PLAYERS: ${state.turnOrder.length} | BOARD: ${state.settings.boardSize}`,
    `AWARDS: Longest Road = ${lrHolderName} (${state.longestRoadLength}) | Largest Army = ${laHolderName} (${state.largestArmyCount})`,
    `BANK STOCK: ${bankStr} | DEV DECK: ${state.devDeckCount} left (Unseen pile: ${unseenDevStr})`,
    `BOARD RESOURCE RICHNESS (! = bottleneck): ${boardPipsStr} | Archetype: ${analysis.dominantArchetype}`,
    '',
    `=== YOUR EMPIRE (${self.name}) ===`,
    `VP: ${myVP} total (${myVP - hiddenVP} public + ${hiddenVP} hidden VP cards) | Pieces: ${self.pieces.settlements.length}/5 S, ${self.pieces.cities.length}/4 C, ${self.pieces.roads.length}/15 R | Your Road Len: ${myRoadLen} | Played Knights: ${self.playedKnights}`,
    `YOUR HAND (${handCount} cards${handCount > 7 ? ' — OVER 7 DISCARD RISK!' : ''}): ${formatResourceCounts(self.resources)}`,
    `YOUR PRODUCTION (${myProfile.totalPips}p): ${myProdStr}${myPortsStr ? ` | Your Ports: ${myPortsStr}` : ' | Ports: none (4:1)'}`,
    `YOUR DEV CARDS: ${unplayedDevs || 'none'}${self.playedDevThisTurn ? ' (already played a dev this turn)' : ''}`,
    ...(myOpenSpots ? [`YOUR OPEN SETTLEMENT SPOTS (0 roads away): ${myOpenSpots}`] : []),
    '',
    `=== OPPONENTS (PUBLIC + CARD TRACKER DEDUCTIONS) ===`,
    ...oppBlocks,
    '',
    `=== HARBORS & PORT PROXIMITY ===`,
    ...harborLines,
    '',
    `=== FULL BOARD HEX MAP ===`,
    ...hexLines,
  ];

  if (options.recentEvents && options.recentEvents.length > 0) {
    sections.push('', `=== RECENT TABLE EVENTS ===`, ...options.recentEvents.slice(-14));
  }

  return sections.join('\n');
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
    situationHeader = `A 7 was rolled! You must discard exactly ${req} cards. Keep cards that build Cities, Settlements, or Dev Cards and dump abundant/re-earnable surplus.`;
  }
  // 2. Incoming trade offer (main phase)
  else if (state.phase === 'main' && getIncomingTradeOffers(state, botId).length > 0) {
    const offer = getIncomingTradeOffers(state, botId)[0];
    const proposer = state.players[offer.fromPlayerId];
    const proposerVP = computePublicVPFromClient(state, offer.fromPlayerId);
    const embargo = isOpponentUnderTradeEmbargo(state, offer.fromPlayerId, tracker);

    // Check if our own harbor already beats this trade
    const myRates = getMaritimeRates(synth, botId);
    let giveTotal = 0;
    let harborCredits = 0;
    for (const r of RESOURCES) {
      const amt = offer.get[r] ?? 0;
      if (amt > 0) {
        harborCredits += Math.floor(amt / myRates[r]);
      }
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
        })
        .filter((x) => !x.touchesSelf && x.oppDesc.length > 0)
        .sort((a, b) => b.oppScore - a.oppScore);

      const chosenHexes = hexEntries.slice(0, 14);
      if (chosenHexes.length === 0) {
        const fallbackHex = board.hexOrder.find((h) => h !== state.robberHexId) ?? board.hexOrder[0];
        menu = [{ index: 0, label: `Move Robber -> ${fallbackHex}`, actions: [{ type: 'moveRobber', hexId: fallbackHex }] }];
      } else {
        menu = chosenHexes.map((x, index) => ({
          index,
          label: `Robber -> ${x.hId} (${x.num ?? '-'}-${x.res ? RESOURCE_LABEL[x.res] : 'Desert'}, ${x.pips}p) | Hits: ${x.oppDesc.join('; ')}`,
          actions: [{ type: 'moveRobber', hexId: x.hId }],
        }));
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
      const sorted = legalRoads
        .map((e) => {
          const lr = computeLongestRoadAfterEdge(state, botId, e);
          return { e, lr, score: (lr.takesLongestRoad ? 50 : 0) + (lr.after - lr.before) * 5 };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 12);
      situationHeader = `FREE ROAD (${state.roadBuildingRemaining} left): Choose best road edge for expansion, port access, or Longest Road.`;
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
          ? `MAIN TURN: Use the full map, port proximity, and CardTracker intel above to pick the highest-EV move (or 2-step MACRO). Set "endTurnAfter": true if you will have no further useful moves after this action.`
          : `SPECIAL BUILDING PHASE: Build/buy if strong (or trim >7 hand), otherwise pass.`;
    }
  }

  if (menu.length === 0) return null;

  const banterRule = options.allowBanter
    ? `Optionally include a witty 1-line "banter" (<= 90 chars) for table chat — NEVER mention your exact hand resources, hidden VP cards, or private dev cards in banter!`
    : `Set "banter" to "".`;

  const systemPrompt = [
    `You are a Grandmaster Settlers of Catan player competing to win (first to ${state.settings.targetVP} VP).`,
    `You are given the complete public board map, harbor ownership & proximity, opponent production profiles, recent table events, and a 100%-legal public CardTracker estimate of opponents' hands & urgent needs.`,
    `Think deeply: race for Cities/Settlements/Largest Army/Longest Road, exploit ports, propose smart trades to opponents who hold what you need, strictly embargo 7+ VP leaders, avoid aimless 4:1 trades, and protect hands >7 from 7-rolls.`,
    `Respond ONLY with valid JSON matching the schema: {"choice": <integer index from OPTIONS>, "endTurnAfter": <boolean>, "banter": <short string>}.`,
    `Always choose a valid integer index from OPTIONS.`,
    banterRule,
  ].join(' ');

  const optionsText = menu.map((m) => `${m.index}: ${m.label}`).join('\n');
  const userPrompt = [
    buildFullIntelligenceBriefing(state, botId, options),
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
