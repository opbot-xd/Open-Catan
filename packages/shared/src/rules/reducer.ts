import type {
  ActionRngContext,
  DevCardType,
  GameAction,
  GameEvent,
  GameState,
} from '../types.js';
import {
  handleBuildCity,
  handleBuildRoad,
  handleBuildSettlement,
  handleBuyDevCard,
  handleEndTurn,
  handlePassSbp,
  handlePlaceFreeRoad,
} from './handlers/buildingAndTurns.js';
import {
  handleAcceptTrade,
  handleCancelTrade,
  handleClaimAll,
  handleClaimResource,
  handleDeclineTrade,
  handleMaritimeTrade,
  handleMarkTradeInterested,
  handleOfferTrade,
} from './handlers/claimsAndTrades.js';
import { handlePlayDevCard } from './handlers/devCards.js';
import { handleOrderRoll, handleSetupAction } from './handlers/orderAndSetup.js';
import { handleDiscardCards, handleMoveRobber, handleStealCard } from './handlers/robberAndDiscard.js';
import { handleRollDice } from './handlers/rollAndProduction.js';
import type { ActionResult } from './helpers.js';
import { getActivePlayerId } from './queries.js';

export * from './stateFactory.js';
export * from './queries.js';

const DEV_ACTION_TO_CARD: Partial<Record<GameAction['type'], DevCardType>> = {
  playKnight: 'knight',
  playRoadBuilding: 'roadBuilding',
  playYearOfPlenty: 'yearOfPlenty',
  playMonopoly: 'monopoly',
};

export function applyAction(
  prevState: GameState,
  playerId: string,
  action: GameAction,
  rngCtx: ActionRngContext = {},
): ActionResult {
  if (prevState.phase === 'lobby') return { error: 'Game has not started yet.' };
  if (prevState.phase === 'gameover') return { error: 'Game is already over.' };
  if (!prevState.players[playerId]) return { error: 'Unknown player.' };

  const state = structuredClone(prevState);
  const events: GameEvent[] = [];

  // Manual claims can be collected anytime before the next dice roll (even out of turn / SBP)
  if (action.type === 'claimResource') {
    return handleClaimResource(state, playerId, action, events);
  }
  if (action.type === 'claimAll') {
    return handleClaimAll(state, playerId, events);
  }

  // Trade responses & cancellations allowed outside strict turn-lock (within main phase)
  if (action.type === 'acceptTrade') return handleAcceptTrade(state, playerId, action, events);
  if (action.type === 'declineTrade') return handleDeclineTrade(state, playerId, action, events);
  if (action.type === 'markTradeInterested') return handleMarkTradeInterested(state, playerId, action, events);
  if (action.type === 'cancelTrade') return handleCancelTrade(state, playerId, action, events);

  // Discard phase: any player in discardRequired can submit
  if (action.type === 'discardCards') {
    return handleDiscardCards(state, playerId, action, events);
  }

  // All remaining actions require being the active player
  if (getActivePlayerId(state) !== playerId) {
    return { error: 'It is not your turn.' };
  }

  if (state.phase === 'order_roll' && state.orderRoll) {
    return handleOrderRoll(state, playerId, action, rngCtx, events);
  }
  if (state.phase === 'setup' && state.setup) {
    return handleSetupAction(state, playerId, action, events);
  }
  if (state.phase === 'roll') {
    if (action.type === 'playKnight') {
      return handlePlayDevCard(state, playerId, 'knight', action, rngCtx, events);
    }
    if (action.type !== 'rollDice') {
      return { error: 'You must roll the dice first.' };
    }
    return handleRollDice(state, playerId, rngCtx, events);
  }
  if (state.phase === 'robber_move') {
    return handleMoveRobber(state, playerId, action, events);
  }
  if (state.phase === 'robber_steal') {
    return handleStealCard(state, playerId, action, rngCtx, events);
  }
  if (state.phase === 'road_building') {
    return handlePlaceFreeRoad(state, playerId, action, events);
  }

  const isMain = state.phase === 'main';
  const isSbp = state.phase === 'sbp';
  if (!isMain && !isSbp) {
    return { error: `Action ${action.type} not allowed in phase ${state.phase}.` };
  }

  switch (action.type) {
    case 'buildRoad':
      return handleBuildRoad(state, playerId, action, isMain, events);
    case 'buildSettlement':
      return handleBuildSettlement(state, playerId, action, isMain, events);
    case 'buildCity':
      return handleBuildCity(state, playerId, action, isMain, events);
    case 'buyDevCard':
      return handleBuyDevCard(state, playerId, isMain, rngCtx, events);
    case 'playKnight':
    case 'playRoadBuilding':
    case 'playYearOfPlenty':
    case 'playMonopoly': {
      if (isSbp && !state.settings.sbpAllowPlayDevCards) {
        return { error: 'Playing development cards during Special Building Phase is disabled.' };
      }
      const cardType = DEV_ACTION_TO_CARD[action.type]!;
      return handlePlayDevCard(state, playerId, cardType, action, rngCtx, events);
    }
    case 'maritimeTrade':
      return handleMaritimeTrade(state, playerId, action, isMain, isSbp, events);
    case 'offerTrade':
      return handleOfferTrade(state, playerId, action, isSbp, rngCtx, events);
    case 'endTurn':
      return handleEndTurn(state, playerId, isMain, events);
    case 'passSbp':
      return handlePassSbp(state, isSbp, events);
    default:
      return { error: `Action ${action.type} is not valid right now.` };
  }
}
