import { RESOURCES } from '../../board/config.js';
import type { ActionRngContext, GameAction, GameEvent, GameState, TradeOffer } from '../../types.js';
import {
  claimPlayerResource,
  pruneUnaffordableOffers,
  validateTradeBundles,
  type ActionResult,
} from '../helpers.js';
import { getAvailableMaritimeRates, hasResources } from '../queries.js';

export function handleClaimResource(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'claimResource' }>,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (player.pendingClaims[action.resource] <= 0) {
    return { error: `No pending ${action.resource} to claim.` };
  }
  claimPlayerResource(state, playerId, action.resource, events, false);
  state.stateVersion++;
  return { state, events };
}

export function handleClaimAll(
  state: GameState,
  playerId: string,
  events: GameEvent[],
): ActionResult {
  let claimedAny = false;
  for (const r of RESOURCES) {
    if (claimPlayerResource(state, playerId, r, events, false)) claimedAny = true;
  }
  if (!claimedAny) return { error: 'No pending resources to claim.' };
  state.stateVersion++;
  return { state, events };
}

export function handleAcceptTrade(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'acceptTrade' }>,
  events: GameEvent[],
): ActionResult {
  if (state.phase !== 'main') return { error: 'Trading is only allowed during the main turn phase.' };
  const idx = state.tradeOffers.findIndex((o) => o.id === action.offerId);
  if (idx === -1) return { error: 'Trade offer is no longer available.' };
  const offer = state.tradeOffers[idx];
  if (offer.fromPlayerId === playerId) return { error: 'Cannot accept your own trade offer.' };
  if (offer.toPlayerIds && !offer.toPlayerIds.includes(playerId)) {
    return { error: 'This trade offer was not sent to you.' };
  }
  const proposer = state.players[offer.fromPlayerId];
  if (!proposer) return { error: 'Proposer no longer exists.' };
  const bundleErr = validateTradeBundles(offer.give, offer.get);
  if (bundleErr) return { error: bundleErr };
  if (!hasResources(proposer.resources, offer.give)) {
    return { error: 'Proposer no longer has the offered resources.' };
  }
  const player = state.players[playerId];
  if (!hasResources(player.resources, offer.get)) {
    return { error: 'You do not have the requested resources.' };
  }

  for (const r of RESOURCES) {
    const g = offer.give[r] ?? 0;
    const t = offer.get[r] ?? 0;
    proposer.resources[r] -= g;
    player.resources[r] += g;
    player.resources[r] -= t;
    proposer.resources[r] += t;
  }
  state.tradeOffers.splice(idx, 1);
  state.stats.tradesCompleted++;
  events.push({
    type: 'tradeAccepted',
    offerId: offer.id,
    fromPlayerId: proposer.id,
    toPlayerId: playerId,
  });
  pruneUnaffordableOffers(state, events);
  state.stateVersion++;
  return { state, events };
}

export function handleDeclineTrade(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'declineTrade' }>,
  events: GameEvent[],
): ActionResult {
  if (state.phase !== 'main') return { error: 'No active trade phase.' };
  const offer = state.tradeOffers.find((o) => o.id === action.offerId);
  if (!offer) return { error: 'Trade offer not found.' };
  if (offer.fromPlayerId === playerId) return { error: 'Use cancelTrade for your own offer.' };
  if (!offer.declinedBy.includes(playerId)) offer.declinedBy.push(playerId);
  offer.interestedBy = offer.interestedBy.filter((id) => id !== playerId);
  events.push({ type: 'tradeDeclined', offerId: offer.id, playerId });
  state.stateVersion++;
  return { state, events };
}

export function handleMarkTradeInterested(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'markTradeInterested' }>,
  events: GameEvent[],
): ActionResult {
  if (state.phase !== 'main') return { error: 'No active trade phase.' };
  const offer = state.tradeOffers.find((o) => o.id === action.offerId);
  if (!offer) return { error: 'Trade offer not found.' };
  if (offer.fromPlayerId === playerId) return { error: 'Cannot mark interest on your own offer.' };
  if (!offer.interestedBy.includes(playerId)) offer.interestedBy.push(playerId);
  events.push({ type: 'tradeInterested', offerId: offer.id, playerId });
  state.stateVersion++;
  return { state, events };
}

export function handleCancelTrade(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'cancelTrade' }>,
  events: GameEvent[],
): ActionResult {
  const idx = state.tradeOffers.findIndex((o) => o.id === action.offerId);
  if (idx === -1) return { error: 'Trade offer not found.' };
  if (state.tradeOffers[idx].fromPlayerId !== playerId) {
    return { error: 'Only the proposer can cancel this trade.' };
  }
  state.tradeOffers.splice(idx, 1);
  events.push({ type: 'tradeCancelled', offerId: action.offerId });
  state.stateVersion++;
  return { state, events };
}

export function handleMaritimeTrade(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'maritimeTrade' }>,
  isMain: boolean,
  isSbp: boolean,
  events: GameEvent[],
): ActionResult {
  if (isSbp && !state.settings.sbpAllowMaritime) {
    return { error: 'Trading is not allowed during Special Building Phase.' };
  }
  if (action.giveResource === action.getResource) {
    return { error: 'Cannot trade a resource for itself.' };
  }
  const availableRates = getAvailableMaritimeRates(state, playerId)[action.giveResource];
  if (!availableRates.includes(action.giveAmount)) {
    return {
      error: `Available rates for ${action.giveResource} are ${availableRates.map((r) => `${r}:1`).join(', ')}.`,
    };
  }
  const player = state.players[playerId];
  const giveAmt = action.giveAmount;
  if (player.resources[action.giveResource] < giveAmt) {
    return { error: `Not enough ${action.giveResource}.` };
  }
  if (state.bank[action.getResource] < 1) {
    return { error: `Bank is out of ${action.getResource}.` };
  }
  player.resources[action.giveResource] -= giveAmt;
  state.bank[action.giveResource] += giveAmt;
  state.bank[action.getResource] -= 1;
  player.resources[action.getResource] += 1;
  events.push({
    type: 'maritimeTraded',
    playerId,
    giveResource: action.giveResource,
    giveAmount: giveAmt,
    getResource: action.getResource,
  });
  if (isMain) pruneUnaffordableOffers(state, events);
  state.stateVersion++;
  return { state, events };
}

export function handleOfferTrade(
  state: GameState,
  playerId: string,
  action: Extract<GameAction, { type: 'offerTrade' }>,
  isSbp: boolean,
  rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  if (isSbp) return { error: 'Player trading is not allowed during Special Building Phase.' };
  const bundleErr = validateTradeBundles(action.give, action.get);
  if (bundleErr) return { error: bundleErr };
  const player = state.players[playerId];
  if (!hasResources(player.resources, action.give)) {
    return { error: 'You do not have the resources you are offering.' };
  }
  if (action.toPlayerIds) {
    if (action.toPlayerIds.length === 0 || action.toPlayerIds.includes(playerId)) {
      return { error: 'Invalid trade recipients.' };
    }
  }
  const offer: TradeOffer = {
    id: rngCtx.nextId ? rngCtx.nextId() : `tr_${state.stateVersion}`,
    fromPlayerId: playerId,
    toPlayerIds: action.toPlayerIds ? action.toPlayerIds.slice() : null,
    give: { ...action.give },
    get: { ...action.get },
    declinedBy: [],
    interestedBy: [],
    createdAt: state.stateVersion,
  };
  state.tradeOffers.push(offer);
  events.push({ type: 'tradeOffered', offer });
  state.stateVersion++;
  return { state, events };
}
