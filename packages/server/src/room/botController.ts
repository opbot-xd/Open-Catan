import {
  chooseSmartBotAction,
  createBotMemory,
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

export class BotController {
  private timer: NodeJS.Timeout | null = null;
  private readonly memories = new Map<string, BotMemory>();
  private readonly tradeOfferOpenedAt = new Map<string, number>();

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
  }

  dispose(): void {
    this.reset();
  }

  /**
   * Feeds strictly per-bot redacted events into every bot's CardTracker
   * so bots remember exact & Bayesian opponent holdings without ever seeing hidden info.
   */
  observeEvents(state: GameState, events: readonly GameEvent[]): void {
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
      // If state already moved on, simply re-evaluate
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
        // Re-check in case another bot needs to act
        this.schedule(config, callbacks);
        return;
      }

      const ok = callbacks.executeBotAction(task.botId, action);
      if (!ok) {
        // Defensive fallback so a bot can never stall a game
        callbacks.fallbackResolveBot(task.botId);
      }
    }, task.delayMs);
  }

  private pickNextTask(state: GameState, config: ServerConfig): ScheduledBotTask | null {
    const baseDelay = config.botActionDelayMs;
    const bots = Object.values(state.players).filter((p) => p.isBot);
    if (bots.length === 0) return null;

    // 1. Any bot with pending manual claims
    for (const bot of bots) {
      if (sumResources(bot.pendingClaims) > 0) {
        return {
          botId: bot.id,
          delayMs: Math.min(200, baseDelay),
          forcedAction: { type: 'claimAll' },
        };
      }
    }

    // 2. Discard phase: any bot required to discard
    if (state.phase === 'discard') {
      for (const bot of bots) {
        if ((state.discardRequired[bot.id] ?? 0) > 0) {
          return {
            botId: bot.id,
            delayMs: Math.round(baseDelay * 0.65),
          };
        }
      }
      return null;
    }

    // 3. Main phase: bots respond promptly to incoming trade offers
    if (state.phase === 'main' && state.tradeOffers.length > 0) {
      for (const bot of bots) {
        const incoming = getIncomingTradeOffers(
          { tradeOffers: state.tradeOffers },
          bot.id,
        );
        if (incoming.length > 0) {
          return {
            botId: bot.id,
            delayMs: Math.round(baseDelay * 0.55),
          };
        }
      }
    }

    // 4. Active player is a bot
    const activeId = getActivePlayerId(state);
    if (!activeId) return null;
    const activePlayer = state.players[activeId];
    if (!activePlayer || !activePlayer.isBot) return null;

    // 4a. If bot has an open outgoing trade offer, wait briefly for humans to accept/decline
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
          // Everyone has declined (or no connected human recipients left) -> cancel and continue
          return {
            botId: activeId,
            delayMs: Math.min(200, baseDelay),
            forcedAction: { type: 'cancelTrade', offerId: ownOffer.id },
          };
        }

        const now = Date.now();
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

    // 4b. Normal active bot action with natural pacing
    const delayMs =
      state.phase === 'order_roll' || state.phase === 'roll'
        ? Math.round(baseDelay * 1.05)
        : baseDelay;

    return {
      botId: activeId,
      delayMs,
    };
  }
}
