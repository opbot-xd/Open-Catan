import { BUILDING_COSTS, PIECE_LIMITS, RESOURCES } from '../board/config.js';
import {
  clientStateToRuleState,
  getActivePlayerId,
  getIncomingTradeOffers,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  hasResources,
  sumResources,
} from '../rules/queries.js';
import type { ClientGameState, GameAction } from '../types.js';
import {
  chooseSmartDiscard,
  chooseSmartMaritimeTrade,
  chooseSmartMonopolyResource,
  chooseSmartTradeOffer,
  chooseSmartYearOfPlenty,
  createBotMemory,
  isRoadPurposeful,
  pickBestCityVertex,
  pickBestRoadEdge,
  pickBestSettlementVertex,
  rankBuildGoals,
  shouldAcceptIncomingTrade,
  shouldPlayMainPhaseKnight,
  shouldPlayPreRollKnight,
  syncBotMemory,
  type BotMemory,
} from './planner.js';
import {
  chooseRobberVictim,
  computeLongestRoadAfterEdge,
  computeSelfTotalVP,
  scoreRobberHex,
  scoreSetupSettlementVertex,
} from './scoring.js';

export { createBotMemory, type BotMemory } from './planner.js';
export {
  chooseRobberVictim,
  computeOpponentThreat,
  computeProductionProfile,
  scoreCityVertex,
  scoreMidgameSettlementVertex,
  scoreRoadEdge,
  scoreRobberHex,
  scoreSetupSettlementVertex,
} from './scoring.js';

const MAX_ACTIONS_PER_TURN = 18;

/**
 * Pure, zero-cheat strategic Catan AI decision engine.
 * Operates strictly on the redacted ClientGameState visible to `botId`.
 */
export function chooseSmartBotAction(
  state: ClientGameState,
  botId: string,
  memory: BotMemory = createBotMemory(),
): GameAction | null {
  const self = state.self;
  if (!self || self.id !== botId) return null;
  if (state.phase === 'lobby' || state.phase === 'gameover') return null;

  syncBotMemory(memory, state.turnNumber);

  // 1. Always claim any pending manual resources first
  if (sumResources(self.pendingClaims) > 0) {
    return { type: 'claimAll' };
  }

  // 2. Discard phase (any listed player can act out of turn)
  if (state.phase === 'discard') {
    const req = state.discardRequired[botId];
    if (req && req > 0) {
      const resources = chooseSmartDiscard(state, botId, req);
      return { type: 'discardCards', resources };
    }
    return null;
  }

  // 3. Respond to incoming player trade offers during main phase
  if (state.phase === 'main') {
    const incoming = getIncomingTradeOffers(state, botId);
    if (incoming.length > 0) {
      const offer = incoming[0];
      if (shouldAcceptIncomingTrade(state, botId, offer)) {
        return { type: 'acceptTrade', offerId: offer.id };
      }
      return { type: 'declineTrade', offerId: offer.id };
    }
  }

  // Remaining actions require being the active player
  const activeId = getActivePlayerId(state);
  if (activeId !== botId) return null;

  // 4. Order roll
  if (state.phase === 'order_roll') {
    return { type: 'rollDice' };
  }

  // 5. Setup snake draft
  if (state.phase === 'setup' && state.setup) {
    const synthState = clientStateToRuleState(state);
    if (state.setup.step === 'settlement') {
      const legal = getLegalSettlementVertices(synthState, botId, true);
      if (legal.length === 0) return null;
      const isRound2 = state.setup.round === 2;
      let bestVertex = legal[0];
      let bestScore = -1e9;
      for (const v of legal) {
        const s = scoreSetupSettlementVertex(state, botId, v, isRound2);
        if (s > bestScore) {
          bestScore = s;
          bestVertex = v;
        }
      }
      return { type: 'placeSetupSettlement', vertexId: bestVertex };
    }

    const bestRoad = pickBestRoadEdge(state, botId, state.setup.lastSettlementVertexId);
    return bestRoad ? { type: 'placeSetupRoad', edgeId: bestRoad } : null;
  }

  // 6. Roll phase (optional pre-roll Knight)
  if (state.phase === 'roll') {
    if (shouldPlayPreRollKnight(state, botId)) {
      return { type: 'playKnight' };
    }
    return { type: 'rollDice' };
  }

  // 7. Robber move
  if (state.phase === 'robber_move') {
    let bestHex = state.board.hexOrder.find((h) => h !== state.robberHexId) ?? state.board.hexOrder[0];
    let bestScore = -1e9;
    for (const hId of state.board.hexOrder) {
      if (hId === state.robberHexId) continue;
      const s = scoreRobberHex(state, botId, hId);
      if (s > bestScore) {
        bestScore = s;
        bestHex = hId;
      }
    }
    return { type: 'moveRobber', hexId: bestHex };
  }

  // 8. Robber steal
  if (state.phase === 'robber_steal') {
    const victimId = chooseRobberVictim(state, botId);
    return victimId ? { type: 'stealCard', victimId } : null;
  }

  // 9. Road Building free roads
  if (state.phase === 'road_building') {
    const bestRoad = pickBestRoadEdge(state, botId);
    return bestRoad ? { type: 'placeFreeRoad', edgeId: bestRoad } : null;
  }

  // 10. Main & Special Building Phase (SBP)
  if (state.phase === 'main' || state.phase === 'sbp') {
    const isMain = state.phase === 'main';
    if (memory.actionsThisTurn >= MAX_ACTIONS_PER_TURN) {
      return isMain ? { type: 'endTurn' } : { type: 'passSbp' };
    }

    const canPlayDev = (isMain || state.settings.sbpAllowPlayDevCards) && !self.playedDevThisTurn;
    const myVP = computeSelfTotalVP(state);
    const targetVP = state.settings.targetVP;
    const vpNeeded = Math.max(0, targetVP - myVP);
    const synthState = clientStateToRuleState(state);

    // 10a. Immediate winning move checks (on own main turn)
    if (isMain && vpNeeded <= 2) {
      const winCity = pickBestCityVertex(state, botId);
      if (vpNeeded <= 1 && winCity && hasResources(self.resources, BUILDING_COSTS.city)) {
        memory.actionsThisTurn++;
        return { type: 'buildCity', vertexId: winCity };
      }
      const winSet = pickBestSettlementVertex(state, botId);
      if (vpNeeded <= 1 && winSet && hasResources(self.resources, BUILDING_COSTS.settlement)) {
        memory.actionsThisTurn++;
        return { type: 'buildSettlement', vertexId: winSet };
      }
      // Check if 1 road wins via Longest Road
      if (hasResources(self.resources, BUILDING_COSTS.road)) {
        const legalRoads = getLegalRoadEdges(synthState, botId);
        const winningRoad = legalRoads.find(
          (e) => computeLongestRoadAfterEdge(state, botId, e).takesLongestRoad,
        );
        if (winningRoad) {
          memory.actionsThisTurn++;
          return { type: 'buildRoad', edgeId: winningRoad };
        }
      }
      // Check if Knight wins via Largest Army
      if (
        canPlayDev &&
        self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < state.turnNumber) &&
        state.largestArmyHolder !== botId &&
        self.playedKnights + 1 >= Math.max(3, state.largestArmyCount + 1)
      ) {
        memory.actionsThisTurn++;
        return { type: 'playKnight' };
      }
    }

    // 10b. Play high-leverage resource dev cards first (Monopoly / Year of Plenty / Road Building)
    if (canPlayDev) {
      if (self.devCards.some((c) => c.type === 'monopoly' && c.boughtTurn < state.turnNumber)) {
        const mono = chooseSmartMonopolyResource(state, botId);
        if (mono) {
          memory.actionsThisTurn++;
          return { type: 'playMonopoly', resource: mono.resource };
        }
      }

      if (self.devCards.some((c) => c.type === 'yearOfPlenty' && c.boughtTurn < state.turnNumber)) {
        const yop = chooseSmartYearOfPlenty(state, botId);
        if (yop) {
          memory.actionsThisTurn++;
          return { type: 'playYearOfPlenty', resources: yop };
        }
      }

      if (self.devCards.some((c) => c.type === 'roadBuilding' && c.boughtTurn < state.turnNumber)) {
        const legalRoads = getLegalRoadEdges(synthState, botId);
        const remainingRoads = PIECE_LIMITS.roads - self.pieces.roads.length;
        if (legalRoads.length > 0 && remainingRoads > 0) {
          memory.actionsThisTurn++;
          return { type: 'playRoadBuilding' };
        }
      }
    }

    // 10c. Build City (top permanent economy + VP upgrade)
    const bestCity = pickBestCityVertex(state, botId);
    if (bestCity && hasResources(self.resources, BUILDING_COSTS.city)) {
      memory.actionsThisTurn++;
      return { type: 'buildCity', vertexId: bestCity };
    }

    // 10d. Build Settlement
    const bestSettlement = pickBestSettlementVertex(state, botId);
    if (bestSettlement && hasResources(self.resources, BUILDING_COSTS.settlement)) {
      memory.actionsThisTurn++;
      return { type: 'buildSettlement', vertexId: bestSettlement };
    }

    // 10e. Purposeful Road (expansion, Longest Road, or hand trim)
    if (hasResources(self.resources, BUILDING_COSTS.road) && isRoadPurposeful(state, botId)) {
      const bestRoad = pickBestRoadEdge(state, botId);
      if (bestRoad) {
        memory.actionsThisTurn++;
        return { type: 'buildRoad', edgeId: bestRoad };
      }
    }

    // 10f. Buy Development Card (if not 1 card shy of an imminent City/Settlement we can trade for)
    if (state.devDeckCount > 0 && hasResources(self.resources, BUILDING_COSTS.devCard)) {
      const goals = rankBuildGoals(state, botId);
      const imminentBigBuild = goals.some(
        (g) => (g.kind === 'city' || g.kind === 'settlement') && g.missing.length === 1,
      );
      const handSize = sumResources(self.resources);
      // Only hold off on buying a dev card if we're 1 card away from City/Settlement and hand is safe
      if (!imminentBigBuild || handSize >= 7 || !isMain) {
        memory.actionsThisTurn++;
        return { type: 'buyDevCard' };
      }
    }

    // 10g. Play Knight in main phase if strategically strong
    if (canPlayDev && shouldPlayMainPhaseKnight(state, botId)) {
      memory.actionsThisTurn++;
      return { type: 'playKnight' };
    }

    // 10h. If maritime trade immediately secures a winning build, take the guaranteed win!
    const maritime = chooseSmartMaritimeTrade(state, botId, memory);
    const hasWinningGoal = rankBuildGoals(state, botId).some((g) => g.winsGame && g.missing.length > 0);
    if (maritime && hasWinningGoal) {
      memory.boughtResourcesThisTurn.add(maritime.getResource);
      memory.actionsThisTurn++;
      return maritime;
    }

    // 10i. Propose a targeted player trade before resorting to worse bank rates (main phase only)
    if (isMain) {
      const tradeOffer = chooseSmartTradeOffer(state, botId, memory);
      if (tradeOffer) {
        memory.tradesOfferedThisTurn++;
        memory.actionsThisTurn++;
        return tradeOffer;
      }
    }

    // 10j. Smart Maritime / Harbor Trade (to unlock a build or trim > 7 cards)
    if (maritime) {
      memory.boughtResourcesThisTurn.add(maritime.getResource);
      memory.actionsThisTurn++;
      return maritime;
    }

    // 10k. If we held off on a Dev Card earlier hoping to trade, and couldn't trade, buy it now if > 5 cards or late game
    if (
      state.devDeckCount > 0 &&
      hasResources(self.resources, BUILDING_COSTS.devCard) &&
      (sumResources(self.resources) >= 6 || myVP >= targetVP - 4)
    ) {
      memory.actionsThisTurn++;
      return { type: 'buyDevCard' };
    }

    // Done for this turn / SBP window!
    return isMain ? { type: 'endTurn' } : { type: 'passSbp' };
  }

  return null;
}

// Re-export RESOURCES check helper for convenience
export { RESOURCES };
