import type { ClientGameState, GameEvent } from '@catan/shared';
import { RESOURCE_LABEL } from '../utils/resourceLabels.js';
import { formatEventToText } from './eventFormat.js';
import type { FlyingCardAnim, GameStore, LogEntry, TurnPlayerActions } from './types.js';

export type SoundTriggerCallback = (event: GameEvent, selfId: string | null) => void;

export function processGameEvents(
  prev: GameStore,
  nextState: ClientGameState,
  events: GameEvent[],
  soundHook: SoundTriggerCallback | null,
) {
  const newLogs: LogEntry[] = [];
  let activeDiceAnim = prev.activeDiceAnim;
  let diceVisualSettled = prev.diceVisualSettled;
  let boardShakeTrigger = prev.boardShakeTrigger;
  let robberAnimTrigger = prev.robberAnimTrigger;
  let longestRoadShimmerUntil = prev.longestRoadShimmerUntil;
  let turnOrderRevealUntil = prev.turnOrderRevealUntil;
  let orderRollWinner = prev.orderRollWinner;
  let monopolyBanner = prev.monopolyBanner;
  let boughtDevReveal = prev.boughtDevReveal;
  let stealReveal = prev.stealReveal;
  let turnCollections = { ...prev.turnCollections };
  let turnActions = { ...prev.turnActions };
  let bankTradeAnnouncement = prev.bankTradeAnnouncement;
  let tradeExchangeAnim = prev.tradeExchangeAnim;
  let tradeOfferBanner = prev.tradeOfferBanner;
  const newFlying: FlyingCardAnim[] = [];

  const getAct = (pId: string): TurnPlayerActions => {
    const existing = turnActions[pId];
    return existing
      ? { ...existing, devPlayed: [...existing.devPlayed] }
      : { roads: 0, settlements: 0, cities: 0, devBought: 0, devPlayed: [] };
  };

  for (const ev of events) {
    soundHook?.(ev, prev.selfId);
    const formatted = formatEventToText(ev, nextState);
    if (formatted) {
      newLogs.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
        text: formatted.text,
        color: formatted.color,
      });
    }

    if (ev.type === 'orderDiceRolled') {
      activeDiceAnim = ev.roll;
      diceVisualSettled = false;
      if (ev.winnerId && ev.finalTurnOrder) {
        turnOrderRevealUntil = Date.now() + 5500;
        orderRollWinner = {
          winnerId: ev.winnerId,
          total: ev.winningTotal ?? ev.roll.total,
        };
      }
    } else if (ev.type === 'diceRolled') {
      activeDiceAnim = ev.roll;
      diceVisualSettled = false;
      turnCollections = {};
    } else if (ev.type === 'turnStarted') {
      turnCollections = {};
      turnActions = {};
      bankTradeAnnouncement = null;
      tradeOfferBanner = null;
    } else if (ev.type === 'robberMoved') {
      robberAnimTrigger++;
      boardShakeTrigger++;
    } else if (ev.type === 'cardStolen') {
      const isParty = prev.selfId === ev.thiefId || prev.selfId === ev.victimId;
      stealReveal = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        thiefId: ev.thiefId,
        victimId: ev.victimId,
        resource: isParty ? ev.resource : undefined,
      };
    } else if (ev.type === 'longestRoadChanged' && ev.holderId) {
      longestRoadShimmerUntil = Date.now() + 2200;
    } else if (ev.type === 'roadBuilt') {
      const act = getAct(ev.playerId);
      act.roads++;
      turnActions = { ...turnActions, [ev.playerId]: act };
    } else if (ev.type === 'settlementBuilt') {
      const act = getAct(ev.playerId);
      act.settlements++;
      turnActions = { ...turnActions, [ev.playerId]: act };
    } else if (ev.type === 'cityBuilt') {
      const act = getAct(ev.playerId);
      act.cities++;
      turnActions = { ...turnActions, [ev.playerId]: act };
    } else if (ev.type === 'devCardPlayed') {
      if (ev.cardType === 'knight') {
        const act = getAct(ev.playerId);
        act.devPlayed.push('Played Knight');
        turnActions = { ...turnActions, [ev.playerId]: act };
      } else if (ev.cardType === 'roadBuilding') {
        const act = getAct(ev.playerId);
        act.devPlayed.push('Played Road Building');
        turnActions = { ...turnActions, [ev.playerId]: act };
      }
    } else if (ev.type === 'yearOfPlentyTaken') {
      const act = getAct(ev.playerId);
      act.devPlayed.push(
        `Year of Plenty (${ev.resources.map((r) => RESOURCE_LABEL[r]).join(' & ')})`,
      );
      turnActions = { ...turnActions, [ev.playerId]: act };
    } else if (ev.type === 'monopolyClaimed') {
      monopolyBanner = {
        playerId: ev.playerId,
        resource: ev.resource,
        totalTaken: ev.totalTaken,
      };
      const act = getAct(ev.playerId);
      act.devPlayed.push(`Monopoly ${RESOURCE_LABEL[ev.resource]} (+${ev.totalTaken})`);
      turnActions = { ...turnActions, [ev.playerId]: act };
    } else if (ev.type === 'maritimeTraded') {
      bankTradeAnnouncement = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        playerId: ev.playerId,
        giveResource: ev.giveResource,
        giveAmount: ev.giveAmount,
        getResource: ev.getResource,
      };
    } else if (ev.type === 'tradeOffered') {
      tradeOfferBanner = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fromPlayerId: ev.offer.fromPlayerId,
        toPlayerIds: ev.offer.toPlayerIds,
        give: ev.offer.give,
        get: ev.offer.get,
      };
    } else if (ev.type === 'tradeAccepted') {
      const matched = prev.gameState?.tradeOffers.find((o) => o.id === ev.offerId);
      tradeExchangeAnim = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fromPlayerId: ev.fromPlayerId,
        toPlayerId: ev.toPlayerId,
        give: matched?.give ?? {},
        get: matched?.get ?? {},
      };
      tradeOfferBanner = null;
    } else if (ev.type === 'devCardBought') {
      const act = getAct(ev.playerId);
      act.devBought++;
      turnActions = { ...turnActions, [ev.playerId]: act };
      if (ev.playerId === prev.selfId && ev.card) {
        boughtDevReveal = ev.card;
      }
    } else if (ev.type === 'resourceClaimed') {
      const curPlayerCol = { ...(turnCollections[ev.playerId] ?? {}) };
      curPlayerCol[ev.resource] = (curPlayerCol[ev.resource] ?? 0) + ev.amount;
      turnCollections = { ...turnCollections, [ev.playerId]: curPlayerCol };

      if (ev.playerId === prev.selfId) {
        const count = Math.min(ev.amount, 5);
        for (let i = 0; i < count; i++) {
          newFlying.push({
            id: `${Date.now()}_${ev.resource}_${i}_${Math.random().toString(36).slice(2, 6)}`,
            resource: ev.resource,
          });
        }
      }
    }
  }

  return {
    newLogs,
    newFlying,
    patchFields: {
      activeDiceAnim,
      diceVisualSettled,
      boardShakeTrigger,
      robberAnimTrigger,
      longestRoadShimmerUntil,
      turnOrderRevealUntil,
      orderRollWinner,
      monopolyBanner,
      boughtDevReveal,
      stealReveal,
      turnCollections,
      turnActions,
      bankTradeAnnouncement,
      tradeExchangeAnim,
      tradeOfferBanner,
    },
  };
}
