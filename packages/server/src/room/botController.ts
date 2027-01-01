import {
  chooseSmartBotAction,
  createBotMemory,
  evaluateSmartIncomingTrade,
  getActivePlayerId,
  getIncomingTradeOffers,
  observeBotEvents,
  reconcileTrackerWithPublicState,
  redactEvent,
  redactState,
  sumResources,
  type BotMemory,
  type GameAction,
  type GameEvent,
  type GameState,
} from '@catan/shared';
import type { ServerConfig } from '../config.js';

export interface BotDriverCallbacks {
  getState: () => GameState;
  executeBotAction: (botId: string, action: GameAction) => boolean;
  fallbackResolveBot: (botId: string) => void;
}

interface ScheduledBotTask {
  botId: string;
  delayMs: number;
  forcedAction?: GameAction;
}

const READABLE_ACTION_EVENTS: ReadonlySet<GameEvent['type']> = new Set<GameEvent['type']>([
  'roadBuilt',
  'settlementBuilt',
  'cityBuilt',
  'devCardBought',
  'devCardPlayed',
  'yearOfPlentyTaken',
  'monopolyClaimed',
  'maritimeTraded',
  'tradeAccepted',
  'robberMoved',
  'cardStolen',
]);

export class BotController {
  private timer: NodeJS.Timeout | null = null;
  private readonly memories = new Map<string, BotMemory>();
  private readonly tradeOfferOpenedAt = new Map<string, number>();
  private lastDiceRollAt = 0;
  private lastVisibleActionAt = 0;

  private getMemory(botId: string): BotMemory {
    let mem = this.memories.get(botId);
    if (!mem) {
      mem = createBotMemory();
      this.memories.set(botId, mem);
    }
    return mem;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  reset(): void {
    this.clearTimer();
    this.memories.clear();
    this.tradeOfferOpenedAt.clear();
    this.lastDiceRollAt = 0;
    this.lastVisibleActionAt = 0;
  }

  dispose(): void {
    this.reset();
  }

  /**
   * Feeds strictly per-bot redacted events into every bot's CardTracker
   * and records animation/readability timestamps so bots pace moves naturally.
   */
  observeEvents(state: GameState, events: readonly GameEvent[]): void {
    const now = Date.now();
    for (const ev of events) {
      if (ev.type === 'diceRolled' || ev.type === 'orderDiceRolled') {
        this.lastDiceRollAt = now;
      } else if (READABLE_ACTION_EVENTS.has(ev.type)) {
        this.lastVisibleActionAt = now;
      } else if (ev.type === 'tradeOffered') {
        if (!this.tradeOfferOpenedAt.has(ev.offer.id)) {
          this.tradeOfferOpenedAt.set(ev.offer.id, now);
        }
      }
    }

    if (state.phase === 'lobby') return;
    for (const p of Object.values(state.players)) {
      if (!p.isBot) continue;
      const mem = this.getMemory(p.id);
      const redactedEvents = events.map((ev) => redactEvent(ev, p.id));
      observeBotEvents(mem.tracker, redactState(state, p.id), redactedEvents);
    }
  }

  /** Reconciles every bot's tracker with a full snapshot (e.g. game start or crash restore). */
  syncSnapshot(state: GameState): void {
    if (state.phase === 'lobby') return;
    for (const p of Object.values(state.players)) {
      if (!p.isBot) continue;
      const mem = this.getMemory(p.id);
      reconcileTrackerWithPublicState(mem.tracker, redactState(state, p.id), p.id);
    }
  }

  schedule(config: ServerConfig, callbacks: BotDriverCallbacks): void {
    this.clearTimer();
    const state = callbacks.getState();
    if (state.phase === 'lobby' || state.phase === 'gameover') {
      return;
    }

    // Prune closed trade offer timestamps
    const activeOfferIds = new Set(state.tradeOffers.map((o) => o.id));
    for (const offerId of this.tradeOfferOpenedAt.keys()) {
      if (!activeOfferIds.has(offerId)) {
        this.tradeOfferOpenedAt.delete(offerId);
      }
    }

    const task = this.pickNextTask(state, config);
    if (!task) return;

    const scheduledVersion = state.stateVersion;
    this.timer = setTimeout(() => {
      this.timer = null;
      const latest = callbacks.getState();
      if (latest.phase === 'lobby' || latest.phase === 'gameover') return;
      if (latest.stateVersion !== scheduledVersion) {
        this.schedule(config, callbacks);
        return;
      }

      const bot = latest.players[task.botId];
      if (!bot || !bot.isBot) return;

      const action =
        task.forcedAction ??
        chooseSmartBotAction(
          redactState(latest, task.botId),
          task.botId,
          this.getMemory(task.botId),
        );

      if (!action) {
        this.schedule(config, callbacks);
        return;
      }

      const ok = callbacks.executeBotAction(task.botId, action);
      if (!ok) {
        callbacks.fallbackResolveBot(task.botId);
      }
    }, task.delayMs);
  }

  private computeWaitAfterAnimation(baseDelay: number, targetPauseMs: number, sinceMs: number): number {
    if (sinceMs <= 0) return baseDelay;
    const elapsed = Date.now() - sinceMs;
    const remaining = Math.max(0, targetPauseMs - elapsed);
    return Math.max(baseDelay, remaining);
  }

  private pickNextTask(state: GameState, config: ServerConfig): ScheduledBotTask | null {
    const baseDelay = config.botActionDelayMs;
    const tradeRespBase = config.botTradeResponseMs;
    const bots = Object.values(state.players).filter((p) => p.isBot);
    if (bots.length === 0) return null;

    const now = Date.now();
    // Wait long enough after a dice roll for the 3D dice to settle (~1.6s) + players to see resources!
    const diceSettlePause = Math.round(baseDelay * 1.6);

    // 1. Any bot with pending manual claims
    for (const bot of bots) {
      if (sumResources(bot.pendingClaims) > 0) {
        return {
          botId: bot.id,
          delayMs: Math.min(350, baseDelay),
          forcedAction: { type: 'claimAll' },
        };
      }
    }

    // 2. Discard phase: any bot required to discard (after dice settle!)
    if (state.phase === 'discard') {
      for (const bot of bots) {
        if ((state.discardRequired[bot.id] ?? 0) > 0) {
          return {
            botId: bot.id,
            delayMs: this.computeWaitAfterAnimation(
              Math.round(baseDelay * 1.05),
              diceSettlePause,
              this.lastDiceRollAt,
            ),
          };
        }
      }
      return null;
    }

    // 3. Main phase: bots respond to incoming trade offers at human reading speed
    //    (gives humans first chance to read & accept offers instead of bots snatching them!)
    if (state.phase === 'main' && state.tradeOffers.length > 0) {
      let bestTradeTask: ScheduledBotTask | null = null;
      let botOffsetIdx = 0;

      for (const bot of bots) {
        const incoming = getIncomingTradeOffers(
          { tradeOffers: state.tradeOffers },
          bot.id,
        );
        if (incoming.length === 0) continue;

        const offer = incoming[0];
        let openedAt = this.tradeOfferOpenedAt.get(offer.id);
        if (openedAt === undefined) {
          openedAt = now;
          this.tradeOfferOpenedAt.set(offer.id, openedAt);
        }

        const mem = this.getMemory(bot.id);
        const willAccept = evaluateSmartIncomingTrade(
          redactState(state, bot.id),
          bot.id,
          offer,
          mem.tracker,
        );

        // Check if other human players are also eligible & haven't declined yet
        const recipients = offer.toPlayerIds
          ? offer.toPlayerIds
          : Object.keys(state.players).filter((id) => id !== offer.fromPlayerId);
        const otherHumansReading = recipients.some((id) => {
          const p = state.players[id];
          return p && !p.isBot && p.connected && !offer.declinedBy.includes(id);
        });

        // Stagger bots slightly so multiple bots don't respond at the exact same millisecond
        const staggerMs = Math.round(botOffsetIdx * Math.min(550, tradeRespBase * 0.22));
        botOffsetIdx++;

        let targetDelay: number;
        if (willAccept) {
          // Give humans plenty of time to read & accept first if it's an open table offer!
          targetDelay = otherHumansReading
            ? Math.round(tradeRespBase * 1.45) + staggerMs
            : tradeRespBase + staggerMs;
        } else {
          // Polite natural decline pause (not instant robotic flash)
          targetDelay = Math.round(tradeRespBase * 0.7) + staggerMs;
        }

        const elapsed = now - openedAt;
        const remaining = Math.max(0, targetDelay - elapsed);
        const forcedAction: GameAction = willAccept
          ? { type: 'acceptTrade', offerId: offer.id }
          : { type: 'declineTrade', offerId: offer.id };

        if (!bestTradeTask || remaining < bestTradeTask.delayMs) {
          bestTradeTask = {
            botId: bot.id,
            delayMs: remaining,
            forcedAction,
          };
        }
      }

      if (bestTradeTask) return bestTradeTask;
    }

    // 4. Active player is a bot
    const activeId = getActivePlayerId(state);
    if (!activeId) return null;
    const activePlayer = state.players[activeId];
    if (!activePlayer || !activePlayer.isBot) return null;

    // 4a. If bot has an open outgoing trade offer, wait patiently for humans to read & respond
    if (state.phase === 'main') {
      const ownOffer = state.tradeOffers.find((o) => o.fromPlayerId === activeId);
      if (ownOffer) {
        const recipients = ownOffer.toPlayerIds
          ? ownOffer.toPlayerIds
          : Object.keys(state.players).filter((id) => id !== activeId);
        const pendingHumans = recipients.filter((id) => {
          const p = state.players[id];
          return p && !p.isBot && p.connected && !ownOffer.declinedBy.includes(id);
        });

        if (pendingHumans.length === 0) {
          return {
            botId: activeId,
            delayMs: Math.round(baseDelay * 0.55),
            forcedAction: { type: 'cancelTrade', offerId: ownOffer.id },
          };
        }

        let openedAt = this.tradeOfferOpenedAt.get(ownOffer.id);
        if (openedAt === undefined) {
          openedAt = now;
          this.tradeOfferOpenedAt.set(ownOffer.id, openedAt);
        }
        const elapsed = now - openedAt;
        const remainingWait = Math.max(0, config.botTradeWaitMs - elapsed);
        return {
          botId: activeId,
          delayMs: remainingWait,
          forcedAction: { type: 'cancelTrade', offerId: ownOffer.id },
        };
      }
    }

    // 4b. Readable, human-like pacing per phase & action
    if (state.phase === 'order_roll') {
      return {
        botId: activeId,
        delayMs: this.computeWaitAfterAnimation(
          Math.round(baseDelay * 1.15),
          diceSettlePause,
          this.lastDiceRollAt,
        ),
      };
    }

    if (state.phase === 'roll') {
      return {
        botId: activeId,
        delayMs: Math.round(baseDelay * 0.9),
      };
    }

    if (state.phase === 'setup') {
      return {
        botId: activeId,
        delayMs:
          state.setup?.step === 'road'
            ? Math.round(baseDelay * 0.85)
            : baseDelay,
      };
    }

    if (state.phase === 'robber_move' || state.phase === 'robber_steal') {
      return {
        botId: activeId,
        delayMs: this.computeWaitAfterAnimation(
          baseDelay,
          diceSettlePause,
          this.lastDiceRollAt,
        ),
      };
    }

    if (state.phase === 'road_building') {
      return {
        botId: activeId,
        delayMs: Math.round(baseDelay * 0.95),
      };
    }

    // Main / SBP: wait for 3D dice to settle AND give players a clear beat to read the bot's
    // turn actions before `endTurn` / `passSbp` clears the TurnAnnouncements feed!
    const readPause = Math.round(baseDelay * 1.25);
    let delayMs = this.computeWaitAfterAnimation(baseDelay, diceSettlePause, this.lastDiceRollAt);
    delayMs = Math.max(
      delayMs,
      this.computeWaitAfterAnimation(baseDelay, readPause, this.lastVisibleActionAt),
    );

    return {
      botId: activeId,
      delayMs,
    };
  }
}
