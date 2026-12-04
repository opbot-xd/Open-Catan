import type { ClientGameState, GameEvent, PlayerColor } from '@catan/shared';
import { RESOURCE_LABEL } from '../utils/resourceLabels.js';

export function formatEventToText(
  ev: GameEvent,
  state: ClientGameState,
): { text: string; color?: PlayerColor } | null {
  const name = (id: string) => state.players[id]?.name ?? 'Player';
  const color = (id: string) => state.players[id]?.color;
  switch (ev.type) {
    case 'gameStarted':
      return { text: 'Game started! Place initial settlements.' };
    case 'orderDiceRolled':
      return {
        text: `${name(ev.playerId)} rolled ${ev.roll.d1} + ${ev.roll.d2} = ${ev.roll.total} for turn order.`,
        color: color(ev.playerId),
      };
    case 'setupSettlementPlaced':
      return { text: `${name(ev.playerId)} placed a settlement.`, color: color(ev.playerId) };
    case 'setupRoadPlaced':
      return { text: `${name(ev.playerId)} placed a road.`, color: color(ev.playerId) };
    case 'diceRolled':
      return {
        text: `${name(ev.roll.rollerId)} rolled ${ev.roll.d1} + ${ev.roll.d2} = ${ev.roll.total}.`,
        color: color(ev.roll.rollerId),
      };
    case 'resourceClaimed':
      return {
        text: `${name(ev.playerId)} claimed ${ev.amount} ${RESOURCE_LABEL[ev.resource]}.`,
        color: color(ev.playerId),
      };
    case 'cardsDiscarded':
      return { text: `${name(ev.playerId)} discarded ${ev.count} cards.`, color: color(ev.playerId) };
    case 'robberMoved':
      return { text: `${name(ev.playerId)} moved the robber.`, color: color(ev.playerId) };
    case 'cardStolen':
      return {
        text: ev.resource
          ? `${name(ev.thiefId)} stole ${RESOURCE_LABEL[ev.resource]} from ${name(ev.victimId)}.`
          : `${name(ev.thiefId)} stole a card from ${name(ev.victimId)}.`,
        color: color(ev.thiefId),
      };
    case 'roadBuilt':
      return {
        text: `${name(ev.playerId)} built a ${ev.free ? 'free ' : ''}road.`,
        color: color(ev.playerId),
      };
    case 'settlementBuilt':
      return { text: `${name(ev.playerId)} built a settlement.`, color: color(ev.playerId) };
    case 'cityBuilt':
      return { text: `${name(ev.playerId)} upgraded to a city.`, color: color(ev.playerId) };
    case 'devCardBought':
      return { text: `${name(ev.playerId)} bought a development card.`, color: color(ev.playerId) };
    case 'devCardPlayed':
      return { text: `${name(ev.playerId)} played ${ev.cardType}.`, color: color(ev.playerId) };
    case 'yearOfPlentyTaken':
      return {
        text: `${name(ev.playerId)} took ${ev.resources.map((r) => RESOURCE_LABEL[r]).join(' & ')} (Year of Plenty).`,
        color: color(ev.playerId),
      };
    case 'monopolyClaimed':
      return {
        text: `${name(ev.playerId)} monopolized ${RESOURCE_LABEL[ev.resource]} (+${ev.totalTaken}!).`,
        color: color(ev.playerId),
      };
    case 'maritimeTraded':
      return {
        text: `${name(ev.playerId)} traded ${ev.giveAmount} ${RESOURCE_LABEL[ev.giveResource]} for 1 ${RESOURCE_LABEL[ev.getResource]}.`,
        color: color(ev.playerId),
      };
    case 'tradeAccepted':
      return {
        text: `${name(ev.toPlayerId)} accepted trade from ${name(ev.fromPlayerId)}.`,
        color: color(ev.toPlayerId),
      };
    case 'longestRoadChanged':
      return ev.holderId
        ? { text: `${name(ev.holderId)} claimed Longest Road (${ev.length})!`, color: color(ev.holderId) }
        : { text: 'Longest Road is now unclaimed.' };
    case 'largestArmyChanged':
      return ev.holderId
        ? { text: `${name(ev.holderId)} claimed Largest Army (${ev.count})!`, color: color(ev.holderId) }
        : { text: 'Largest Army is now unclaimed.' };
    case 'sbpStarted':
      return { text: 'Special Building Phase started.' };
    case 'turnStarted':
      return { text: `Turn ${ev.turnNumber}: ${name(ev.playerId)}'s turn.`, color: color(ev.playerId) };
    case 'gameWon':
      return { text: `🏆 ${name(ev.winnerId)} won the game!`, color: color(ev.winnerId) };
    default:
      return null;
  }
}
