import { RESOURCES } from '../board/config.js';
import {
  getActivePlayerId,
  getIncomingTradeOffers,
  sumResources,
} from '../rules/queries.js';
import type { ClientGameState, GameAction } from '../types.js';
import {
  chooseSmartTradeOffer,
  createBotMemory,
  pickBestRoadEdge,
  shouldAcceptIncomingTrade,
  shouldPlayPreRollKnight,
  syncBotMemory,
  type BotMemory,
} from './planner.js';
import {
  chooseRobberVictim,
  scoreRobberHex,
} from './scoring.js';
import {
  evaluateFullBoardState,
  searchBestDiscard,
  searchBestRoadBuildingEdge,
  searchBestSetupSettlement,
  searchBestTurnPlan,
} from './search.js';
import {
  createCardTracker,
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getProbOpponentHasResource,
  getStealDistribution,
  observeBotEvents,
  reconcileTrackerWithPublicState,
  type CardTrackerState,
  type PlayerCardBelief,
} from './tracker.js';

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
export {
  evaluateFullBoardState,
  searchBestDiscard,
  searchBestRoadBuildingEdge,
  searchBestSetupSettlement,
  searchBestTurnPlan,
} from './search.js';
export {
  analyzeBoardForSetup,
  buildStrategyProfile,
  classifyDraftSeat,
  pickStrategicSetupRoad,
  scoreStrategicOpeningEmpire,
  scoreStrategicSetupRoad,
  scoreStrategicSetupVertex,
  searchStrategicSetupSettlement,
  selectSetupStrategy,
  type BoardSetupAnalysis,
  type DraftSeatRole,
  type PortClusterOpportunity,
  type SetupArchetype,
  type SetupStrategyProfile,
} from './setup.js';
export {
  chooseCleverTradeOffer,
  evaluateSmartIncomingTrade,
  isOpponentUnderTradeEmbargo,
  STRICT_TRADE_EMBARGO_VP,
} from './trading.js';
export {
  buildLlmDecisionPrompt,
  classifyDecisionTier,
  formatRedactedEventForLlm,
  getZeroChoiceBotAction,
  type LlmDecisionPrompt,
  type LlmDecisionTier,
  type LlmMenuOption,
  type LlmMenuOptions,
} from './llmMenu.js';
export {
  createCardTracker,
  estimateOpponentHiddenVP,
  getExpectedOpponentResource,
  getOpponentMaxPossibleVP,
  getProbOpponentHasResource,
  getStealDistribution,
  getUnseenDevCounts,
  observeBotEvents,
  reconcileTrackerWithPublicState,
  type CardTrackerState,
  type PlayerCardBelief,
} from './tracker.js';

const MAX_ACTIONS_PER_TURN = 18;

/**
 * Pure, zero-cheat Grandmaster Catan AI decision engine.
 * Combines exact + Bayesian opponent card counting, setup snake-draft lookahead,
 * exhaustive discard optimization, joint 2-road search, and multi-step beam search
 * strictly on the redacted ClientGameState visible to `botId`.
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
  reconcileTrackerWithPublicState(memory.tracker, state, botId);

  // 1. Always claim any pending manual resources first
  if (sumResources(self.pendingClaims) > 0) {
    return { type: 'claimAll' };
  }

  // 2. Discard phase: exhaustive combinatorial optimization over every valid discard tuple
  if (state.phase === 'discard') {
    const req = state.discardRequired[botId];
    if (req && req > 0) {
      const resources = searchBestDiscard(state, botId, req, memory.tracker);
      return { type: 'discardCards', resources };
    }
    return null;
  }

  // 3. Respond to incoming player trade offers using belief-aware utility & anti-kingmaking
  if (state.phase === 'main') {
    const incoming = getIncomingTradeOffers(state, botId);
    if (incoming.length > 0) {
      const offer = incoming[0];
      if (shouldAcceptIncomingTrade(state, botId, offer, memory.tracker)) {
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

  // 5. Setup snake draft (Round 1 snake-draft minimax lookahead; Round 2 joint settlement+road)
  if (state.phase === 'setup' && state.setup) {
    if (state.setup.step === 'settlement') {
      const bestVertex = searchBestSetupSettlement(state, botId);
      return bestVertex ? { type: 'placeSetupSettlement', vertexId: bestVertex } : null;
    }
    const bestRoad = pickBestRoadEdge(state, botId, state.setup.lastSettlementVertexId);
    return bestRoad ? { type: 'placeSetupRoad', edgeId: bestRoad } : null;
  }

  // 6. Roll phase (pre-roll Knight when robbed or winning Largest Army)
  if (state.phase === 'roll') {
    if (shouldPlayPreRollKnight(state, botId)) {
      return { type: 'playKnight' };
    }
    return { type: 'rollDice' };
  }

  // 7. Robber move (belief-aware leader targeting, urgent-need hex blocking, expected steal value)
  if (state.phase === 'robber_move') {
    let bestHex = state.board.hexOrder.find((h) => h !== state.robberHexId) ?? state.board.hexOrder[0];
    let bestScore = -1e9;
    for (const hId of state.board.hexOrder) {
      if (hId === state.robberHexId) continue;
      const s = scoreRobberHex(state, botId, hId, memory.tracker);
      if (s > bestScore) {
        bestScore = s;
        bestHex = hId;
      }
    }
    return { type: 'moveRobber', hexId: bestHex };
  }

  // 8. Robber steal (belief-aware expected stolen card utility + threat)
  if (state.phase === 'robber_steal') {
    const victimId = chooseRobberVictim(state, botId, memory.tracker);
    return victimId ? { type: 'stealCard', victimId } : null;
  }

  // 9. Road Building free roads (joint 2-road lookahead search!)
  if (state.phase === 'road_building') {
    const bestRoad = searchBestRoadBuildingEdge(state, botId, memory.tracker);
    return bestRoad ? { type: 'placeFreeRoad', edgeId: bestRoad } : null;
  }

  // 10. Main & Special Building Phase (multi-step beam search over full turn sequences!)
  if (state.phase === 'main' || state.phase === 'sbp') {
    const isMain = state.phase === 'main';
    if (memory.actionsThisTurn >= MAX_ACTIONS_PER_TURN) {
      return isMain ? { type: 'endTurn' } : { type: 'passSbp' };
    }

    const plan = searchBestTurnPlan(
      state,
      botId,
      memory.boughtResourcesThisTurn,
      memory.tracker,
    );

    // Before ending turn or paying a steep 3:1 / 4:1 bank trade (when not winning immediately),
    // try a laser-targeted player trade to an opponent our CardTracker believes holds the needed card!
    if (
      isMain &&
      !plan.isWinningLine &&
      memory.tradesOfferedThisTurn === 0 &&
      (plan.action.type === 'endTurn' || plan.usesExpensiveMaritime)
    ) {
      const tradeOffer = chooseSmartTradeOffer(state, botId, memory);
      if (tradeOffer) {
        memory.tradesOfferedThisTurn++;
        memory.actionsThisTurn++;
        return tradeOffer;
      }
    }

    if (plan.action.type !== 'endTurn' && plan.action.type !== 'passSbp') {
      memory.actionsThisTurn++;
      if (plan.action.type === 'maritimeTrade') {
        memory.boughtResourcesThisTurn.add(plan.action.getResource);
      }
    }

    return plan.action;
  }

  return null;
}

export { RESOURCES };
