import { PIECE_LIMITS } from '../../board/config.js';
import type {
  ActionRngContext,
  DevCardType,
  GameAction,
  GameEvent,
  GameState,
  Resource,
} from '../../types.js';
import {
  autoClaimAllPlayers,
  checkWinnerOnOwnTurn,
  pruneUnaffordableOffers,
  syncLargestArmy,
  type ActionResult,
} from '../helpers.js';
import { getLegalRoadEdges } from '../queries.js';
import { emptyPlayedDevCards } from '../stateFactory.js';

export function handlePlayDevCard(
  state: GameState,
  playerId: string,
  cardType: DevCardType,
  action: GameAction,
  _rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  const player = state.players[playerId];
  if (player.playedDevThisTurn) {
    return { error: 'You can only play one development card per turn.' };
  }
  const idx = player.devCards.findIndex(
    (c) => c.type === cardType && c.boughtTurn < state.turnNumber,
  );
  if (idx === -1) {
    const hasNew = player.devCards.some((c) => c.type === cardType);
    return {
      error: hasNew
        ? 'Development cards cannot be played on the same turn they were bought.'
        : `You do not have a playable ${cardType} card.`,
    };
  }

  const currentPhase = state.phase as 'roll' | 'main' | 'sbp';
  if (!player.playedDevCards) {
    player.playedDevCards = emptyPlayedDevCards();
  }

  if (cardType === 'knight') {
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedKnights++;
    player.playedDevCards.knight++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'knight' });
    autoClaimAllPlayers(state, events);
    syncLargestArmy(state, playerId, events);
    state.returnPhase = currentPhase;
    state.phase = 'robber_move';
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'roadBuilding') {
    const remainingPieces = PIECE_LIMITS.roads - player.pieces.roads.length;
    const legalSpots = getLegalRoadEdges(state, playerId).length;
    const count = Math.min(2, remainingPieces, legalSpots);
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.roadBuilding++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'roadBuilding' });
    if (count > 0) {
      state.returnPhase = currentPhase;
      state.roadBuildingRemaining = count;
      state.phase = 'road_building';
    } else if (currentPhase === 'main') {
      checkWinnerOnOwnTurn(state, events);
    }
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'yearOfPlenty') {
    if (action.type !== 'playYearOfPlenty') return { error: 'Invalid Year of Plenty action.' };
    const [r1, r2] = action.resources;
    const taken: Resource[] = [];
    if (state.bank[r1] > 0) {
      state.bank[r1]--;
      player.resources[r1]++;
      taken.push(r1);
    }
    if (state.bank[r2] > 0) {
      state.bank[r2]--;
      player.resources[r2]++;
      taken.push(r2);
    }
    if (taken.length === 0) {
      return { error: 'Bank has none of the requested resources.' };
    }
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.yearOfPlenty++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'yearOfPlenty' });
    events.push({ type: 'yearOfPlentyTaken', playerId, resources: taken });
    state.stateVersion++;
    return { state, events };
  }

  if (cardType === 'monopoly') {
    if (action.type !== 'playMonopoly') return { error: 'Invalid Monopoly action.' };
    const res = action.resource;
    player.devCards.splice(idx, 1);
    player.playedDevThisTurn = true;
    player.playedDevCards.monopoly++;
    events.push({ type: 'devCardPlayed', playerId, cardType: 'monopoly' });
    autoClaimAllPlayers(state, events);
    let totalTaken = 0;
    const fromPlayers: Record<string, number> = {};
    for (const [otherId, other] of Object.entries(state.players)) {
      if (otherId === playerId) continue;
      const amt = other.resources[res];
      if (amt > 0) {
        other.resources[res] = 0;
        player.resources[res] += amt;
        totalTaken += amt;
        fromPlayers[otherId] = amt;
      }
    }
    events.push({ type: 'monopolyClaimed', playerId, resource: res, totalTaken, fromPlayers });
    if (currentPhase === 'main') pruneUnaffordableOffers(state, events);
    state.stateVersion++;
    return { state, events };
  }

  return { error: 'Victory Point cards are never played manually.' };
}
