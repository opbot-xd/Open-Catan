import {
  buildLlmDecisionPrompt,
  chooseSmartBotAction,
  createBotMemory,
  evaluateSmartIncomingTrade,
  formatRedactedEventForLlm,
  getActivePlayerId,
  getIncomingTradeOffers,
  getZeroChoiceBotAction,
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
import type { LlmLogStore } from '../llm/llmLogs.js';
import type { LlmDecisionProvider } from '../llm/types.js';

export interface BotDriverCallbacks {
  getState: () => GameState;
  executeBotAction: (botId: string, action: GameAction) => boolean;
  fallbackResolveBot: (botId: string) => void;
  onBotStatus?: (botId: string, thinking: boolean, banter?: string) => void;
}

interface ScheduledBotTask {
  botId: string;
  delayMs: number;
  forcedAction?: GameAction;
}

interface InFlightLlmRequest {
  botId: string;
  version: number;
  controller: AbortController;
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

/**
 * Actions that either leave `main`/`sbp`, wait for human trade responses,
 * or immediately grant new cards (so Gemini must inspect its new hand before ending turn!).
 */
const NO_AUTO_END_TURN_ACTIONS: ReadonlySet<GameAction['type']> = new Set<GameAction['type']>([
  'playKnight',
  'playRoadBuilding',
  'playYearOfPlenty',
  'playMonopoly',
  'offerTrade',
]);

export class BotController {
  private timer: NodeJS.Timeout | null = null;
  private readonly memories = new Map<string, BotMemory>();
  private readonly pendingActionsByBot = new Map<string, GameAction[]>();
  private readonly recentEventsByBot = new Map<string, string[]>();
  private readonly lastBanterTurnByBot = new Map<string, number>();
  private readonly tradeOfferOpenedAt = new Map<string, number>();
  private inFlightLlm: InFlightLlmRequest | null = null;
  private lastDiceRollAt = 0;
  private lastVisibleActionAt = 0;

  constructor(
    private readonly llmProvider?: LlmDecisionProvider | null,
    private readonly llmLogs?: LlmLogStore | null,
  ) {}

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

  private abortInFlight(callbacks?: BotDriverCallbacks): void {
    if (this.inFlightLlm) {
      const oldBotId = this.inFlightLlm.botId;
      this.inFlightLlm.controller.abort();
      this.inFlightLlm = null;
      callbacks?.onBotStatus?.(oldBotId, false);
    }
  }

  reset(callbacks?: BotDriverCallbacks): void {
    this.clearTimer();
    this.abortInFlight(callbacks);
    this.memories.clear();
    this.pendingActionsByBot.clear();
    this.recentEventsByBot.clear();
    this.lastBanterTurnByBot.clear();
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
      const redactedState = redactState(state, p.id);
      const redactedEvents = events.map((ev) => redactEvent(ev, p.id));
      observeBotEvents(mem.tracker, redactedState, redactedEvents);

      if (p.botKind === 'llm') {
        let log = this.recentEventsByBot.get(p.id);
        if (!log) {
          log = [];
          this.recentEventsByBot.set(p.id, log);
        }
        for (const ev of redactedEvents) {
          const line = formatRedactedEventForLlm(ev, redactedState, p.id);
          if (line) log.push(line);
        }
        if (log.length > 20) {
          log.splice(0, log.length - 20);
        }
      }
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

    // Abort stale in-flight LLM call if state moved on or game ended
    if (this.inFlightLlm) {
      if (
        state.phase === 'lobby' ||
        state.phase === 'gameover' ||
        this.inFlightLlm.version !== state.stateVersion
      ) {
        this.abortInFlight(callbacks);
      } else {
        // Already actively awaiting Gemini for this exact stateVersion!
        return;
      }
    }

    if (state.phase === 'lobby' || state.phase === 'gameover') {
      this.pendingActionsByBot.clear();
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

      if (task.forcedAction) {
        const ok = callbacks.executeBotAction(task.botId, task.forcedAction);
        if (!ok) {
          callbacks.fallbackResolveBot(task.botId);
        }
        return;
      }

      if (bot.botKind === 'llm' && this.llmProvider?.isAvailable()) {
        void this.executeLlmTurn(latest, task.botId, scheduledVersion, config, callbacks);
        return;
      }

      this.executeSmartTurn(latest, task.botId, config, callbacks);
    }, task.delayMs);
  }

  private executeSmartTurn(
    latest: GameState,
    botId: string,
    config: ServerConfig,
    callbacks: BotDriverCallbacks,
  ): void {
    const action = chooseSmartBotAction(
      redactState(latest, botId),
      botId,
      this.getMemory(botId),
    );
    if (!action) {
      this.schedule(config, callbacks);
      return;
    }
    const ok = callbacks.executeBotAction(botId, action);
    if (!ok) {
      callbacks.fallbackResolveBot(botId);
    }
  }

  private shouldAllowBanter(state: GameState, botId: string): boolean {
    if (state.phase === 'setup') return state.setup?.step === 'settlement';
    if (state.phase === 'robber_move') return true;
    const lastTurn = this.lastBanterTurnByBot.get(botId) ?? -99;
    return state.turnNumber - lastTurn >= 3;
  }

  private async executeLlmTurn(
    snapshot: GameState,
    botId: string,
    scheduledVersion: number,
    config: ServerConfig,
    callbacks: BotDriverCallbacks,
  ): Promise<void> {
    const mem = this.getMemory(botId);
    if (mem.turnNumber !== snapshot.turnNumber) {
      mem.turnNumber = snapshot.turnNumber;
      mem.tradesOfferedThisTurn = 0;
      mem.boughtResourcesThisTurn.clear();
      mem.actionsThisTurn = 0;
      this.pendingActionsByBot.delete(botId);
    }

    const botName = snapshot.players[botId]?.name ?? botId;

    // 1. Execute queued macro / follow-up action first (zero extra LLM calls!)
    const queued = this.pendingActionsByBot.get(botId);
    if (queued && queued.length > 0) {
      if (snapshot.phase === 'main' || snapshot.phase === 'sbp') {
        const nextAct = queued.shift()!;
        if (queued.length === 0) this.pendingActionsByBot.delete(botId);
        const ok = callbacks.executeBotAction(botId, nextAct);
        if (ok) {
          this.llmLogs?.record({
            turnNumber: snapshot.turnNumber,
            phase: snapshot.phase,
            botId,
            botName,
            status: 'macro_step',
            chosenLabel: `${nextAct.type} (queued follow-up, 0 API calls)`,
          });
          return;
        }
        // Macro step became invalid -> clear rest of queue and re-decide cleanly
        this.pendingActionsByBot.delete(botId);
      } else {
        this.pendingActionsByBot.delete(botId);
      }
    }

    const redacted = redactState(snapshot, botId);
    reconcileTrackerWithPublicState(mem.tracker, redacted, botId);
    const menuOpts = {
      tradesOfferedThisTurn: mem.tradesOfferedThisTurn,
      allowBanter: this.shouldAllowBanter(snapshot, botId),
      tracker: mem.tracker,
      recentEvents: this.recentEventsByBot.get(botId),
    };

    // 2. Zero-choice deterministic fast-path (skips Gemini when there is no real decision!)
    const zeroChoice = getZeroChoiceBotAction(redacted, botId, menuOpts);
    if (zeroChoice) {
      this.llmLogs?.record({
        turnNumber: snapshot.turnNumber,
        phase: snapshot.phase,
        botId,
        botName,
        status: 'zero_choice',
        chosenLabel: `${zeroChoice.type} (auto fast-path, 0 API calls)`,
      });
      const ok = callbacks.executeBotAction(botId, zeroChoice);
      if (!ok) callbacks.fallbackResolveBot(botId);
      return;
    }

    // 3. Build compact enumerated prompt & invoke Gemini asynchronously
    const prompt = buildLlmDecisionPrompt(redacted, botId, menuOpts);
    if (!prompt || !this.llmProvider) {
      this.executeSmartTurn(snapshot, botId, config, callbacks);
      return;
    }

    const controller = new AbortController();
    this.inFlightLlm = { botId, version: scheduledVersion, controller };
    callbacks.onBotStatus?.(botId, true);
    const callStartedAt = Date.now();

    let choiceResult = null;
    try {
      choiceResult = await this.llmProvider.chooseOption(prompt, controller.signal);
    } catch {
      choiceResult = null;
    } finally {
      if (this.inFlightLlm?.controller === controller) {
        this.inFlightLlm = null;
      }
    }

    const elapsedMs = choiceResult?.latencyMs ?? Date.now() - callStartedAt;

    // Verify state did not move while Gemini was thinking
    const latest = callbacks.getState();
    if (
      controller.signal.aborted ||
      latest.phase === 'lobby' ||
      latest.phase === 'gameover' ||
      latest.stateVersion !== scheduledVersion
    ) {
      this.llmLogs?.record({
        turnNumber: snapshot.turnNumber,
        phase: snapshot.phase,
        botId,
        botName,
        status: 'aborted',
        tier: prompt.tier,
        modelUsed: choiceResult?.modelUsed,
        latencyMs: elapsedMs,
        note: 'State changed while Gemini was thinking; stale response discarded.',
      });
      callbacks.onBotStatus?.(botId, false);
      return;
    }

    if (choiceResult) {
      const chosenOption = prompt.options[choiceResult.choiceIndex];
      if (chosenOption && chosenOption.actions.length > 0) {
        const banter = menuOpts.allowBanter ? choiceResult.banter : undefined;
        if (banter) {
          this.lastBanterTurnByBot.set(botId, latest.turnNumber);
        }
        callbacks.onBotStatus?.(botId, false, banter);

        const actionsToRun = chosenOption.actions.slice();
        const lastAction = actionsToRun[actionsToRun.length - 1];
        const appendedEndTurn =
          choiceResult.endTurnAfter &&
          !chosenOption.isEndAction &&
          (latest.phase === 'main' || latest.phase === 'sbp') &&
          !NO_AUTO_END_TURN_ACTIONS.has(lastAction.type);
        if (appendedEndTurn) {
          actionsToRun.push(latest.phase === 'main' ? { type: 'endTurn' } : { type: 'passSbp' });
        }

        const firstAction = actionsToRun.shift()!;
        if (actionsToRun.length > 0) {
          this.pendingActionsByBot.set(botId, actionsToRun);
        }
        if (firstAction.type === 'offerTrade') {
          mem.tradesOfferedThisTurn++;
        }

        const ok = callbacks.executeBotAction(botId, firstAction);
        if (ok) {
          this.llmLogs?.record({
            turnNumber: latest.turnNumber,
            phase: latest.phase,
            botId,
            botName,
            status: 'ok',
            tier: prompt.tier,
            modelUsed: choiceResult.modelUsed,
            latencyMs: elapsedMs,
            chosenLabel: chosenOption.label,
            endTurnAfter: appendedEndTurn,
            banter,
            thoughts: choiceResult.thoughts,
            rawResponse: choiceResult.rawResponse,
            systemPrompt: prompt.systemPrompt,
            userPrompt: prompt.userPrompt,
          });
          return;
        }
        this.pendingActionsByBot.delete(botId);
      }
    }

    // 4. Hard safety fallback: if Gemini failed/429/timed-out/rejected, use local smart bot!
    const lastProviderErr = this.llmProvider.getDiagnostics?.().lastError;
    this.llmLogs?.record({
      turnNumber: latest.turnNumber,
      phase: latest.phase,
      botId,
      botName,
      status: 'fallback',
      tier: prompt.tier,
      modelUsed: choiceResult?.modelUsed,
      latencyMs: elapsedMs,
      thoughts: choiceResult?.thoughts,
      rawResponse: choiceResult?.rawResponse,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      note: choiceResult
        ? 'Chosen option failed validation; fell back to local Smart Bot.'
        : `Gemini failed/429/timeout${lastProviderErr ? ` (${lastProviderErr})` : ''}; fell back to local Smart Bot.`,
    });
    callbacks.onBotStatus?.(botId, false);
    this.executeSmartTurn(latest, botId, config, callbacks);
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

        const recipients = offer.toPlayerIds
          ? offer.toPlayerIds
          : Object.keys(state.players).filter((id) => id !== offer.fromPlayerId);
        const otherHumansReading = recipients.some((id) => {
          const p = state.players[id];
          return p && !p.isBot && p.connected && !offer.declinedBy.includes(id);
        });
        const staggerMs = Math.round(botOffsetIdx * Math.min(550, tradeRespBase * 0.22));
        botOffsetIdx++;

        // For LLM bots: auto-decline if unaffordable without calling Gemini; otherwise let Gemini decide!
        if (bot.botKind === 'llm' && this.llmProvider?.isAvailable()) {
          const redacted = redactState(state, bot.id);
          const zeroAct = getZeroChoiceBotAction(redacted, bot.id);
          const targetDelay = zeroAct
            ? Math.round(tradeRespBase * 0.7) + staggerMs
            : (otherHumansReading ? Math.round(tradeRespBase * 1.35) : tradeRespBase) + staggerMs;
          const remaining = Math.max(0, targetDelay - (now - openedAt));
          if (!bestTradeTask || remaining < bestTradeTask.delayMs) {
            bestTradeTask = {
              botId: bot.id,
              delayMs: remaining,
              ...(zeroAct ? { forcedAction: zeroAct } : {}),
            };
          }
          continue;
        }

        const mem = this.getMemory(bot.id);
        const willAccept = evaluateSmartIncomingTrade(
          redactState(state, bot.id),
          bot.id,
          offer,
          mem.tracker,
        );

        let targetDelay: number;
        if (willAccept) {
          targetDelay = otherHumansReading
            ? Math.round(tradeRespBase * 1.45) + staggerMs
            : tradeRespBase + staggerMs;
        } else {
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
