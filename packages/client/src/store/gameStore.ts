import { create } from 'zustand';
import { applyClientPatch, STANDARD_BOARD_MAX_PLAYERS } from '@catan/shared';
import { processGameEvents, type SoundTriggerCallback } from './eventEffects.js';
import type { GameStore } from './types.js';
import { loadSavedSettings, saveSettings } from './uiSettings.js';

export * from './types.js';
export type { SoundTriggerCallback } from './eventEffects.js';

let soundHook: SoundTriggerCallback | null = null;
export function registerEventSoundHook(cb: SoundTriggerCallback): void {
  soundHook = cb;
}

export const useGameStore = create<GameStore>((set, get) => ({
  wsStatus: 'idle',
  rttMs: null,
  role: 'player',
  spectatorCount: 0,
  selfId: null,
  llmBotsAvailable: false,
  maxLlmBots: 2,
  botThinkingById: {},
  botBanterById: {},
  authError: null,
  disconnectedSeats: [],
  gameState: null,
  turnDeadline: null,
  sbpDeadline: null,

  activeDiceAnim: null,
  diceVisualSettled: true,
  boardShakeTrigger: 0,
  longestRoadShimmerUntil: 0,
  turnOrderRevealUntil: 0,
  orderRollWinner: null,
  flyingCards: [],
  turnCollections: {},
  turnActions: {},
  bankTradeAnnouncement: null,
  tradeExchangeAnim: null,
  tradeOfferBanner: null,
  monopolyBanner: null,
  boughtDevReveal: null,
  stealReveal: null,

  buildMode: 'none',
  confirmTarget: null,
  dockTab: 'trade',
  devModal: 'none',
  toasts: [],
  uiSettings: loadSavedSettings(),

  setWsStatus: (wsStatus) => set({ wsStatus }),
  setRttMs: (rttMs) => set({ rttMs }),
  setAuthError: (authError, disconnectedSeats = []) => set({ authError, disconnectedSeats }),

  applyWelcome: ({ playerId, role, spectatorCount, state, llmBotsAvailable, maxLlmBots }) =>
    set({
      selfId: playerId,
      role,
      spectatorCount,
      gameState: state,
      llmBotsAvailable: Boolean(llmBotsAvailable),
      maxLlmBots: maxLlmBots ?? 2,
      botThinkingById: {},
      botBanterById: {},
      authError: null,
      disconnectedSeats: [],
      buildMode: 'none',
      confirmTarget: null,
      diceVisualSettled: true,
      turnCollections: {},
      turnActions: {},
      bankTradeAnnouncement: null,
      tradeExchangeAnim: null,
      tradeOfferBanner: null,
      stealReveal: null,
      orderRollWinner: null,
    }),

  applySnapshot: ({ state, turnDeadline, sbpDeadline }) => {
    const prevBoardSize = get().gameState?.settings.boardSize;
    const prevPhase = get().gameState?.phase;
    const autoUpgradedToLarge =
      prevPhase === 'lobby' &&
      state.phase === 'lobby' &&
      prevBoardSize === 'standard' &&
      state.settings.boardSize === 'large' &&
      Object.keys(state.players).length > STANDARD_BOARD_MAX_PLAYERS;

    set((prev) => {
      const wasLobby = prev.gameState?.phase === 'lobby';
      const nowSetup = state.phase === 'setup';
      const resetTurnCol =
        state.phase === 'lobby' ||
        state.phase === 'order_roll' ||
        state.phase === 'setup' ||
        state.phase === 'gameover';
      const resetOrderWinner = state.phase === 'lobby' || state.phase === 'order_roll';
      return {
        gameState: state,
        turnDeadline,
        sbpDeadline,
        buildMode: 'none',
        confirmTarget: null,
        turnCollections: resetTurnCol ? {} : prev.turnCollections,
        turnActions: resetTurnCol ? {} : prev.turnActions,
        bankTradeAnnouncement: resetTurnCol ? null : prev.bankTradeAnnouncement,
        tradeExchangeAnim: resetTurnCol ? null : prev.tradeExchangeAnim,
        tradeOfferBanner: resetTurnCol ? null : prev.tradeOfferBanner,
        orderRollWinner: resetOrderWinner ? null : prev.orderRollWinner,
        botThinkingById: resetTurnCol ? {} : prev.botThinkingById,
        botBanterById: resetTurnCol ? {} : prev.botBanterById,
        turnOrderRevealUntil: wasLobby && nowSetup ? Date.now() + 3500 : prev.turnOrderRevealUntil,
      };
    });

    if (autoUpgradedToLarge) {
      get().addToast('Switched to Big Board (5+ players in lobby).', 'info');
    }
  },

  applyEvents: ({ events, patch, turnDeadline, sbpDeadline }) => {
    const prev = get();
    if (!prev.gameState) return;
    const nextState = applyClientPatch(prev.gameState, patch);
    const { newFlying, patchFields } = processGameEvents(
      prev,
      nextState,
      events,
      soundHook,
    );

    if (newFlying.length > 0) {
      setTimeout(() => {
        set((s) => ({
          flyingCards: s.flyingCards.filter((f) => !newFlying.some((nf) => nf.id === f.id)),
        }));
      }, 900);
    }

    set({
      gameState: nextState,
      turnDeadline,
      sbpDeadline,
      ...patchFields,
      flyingCards: [...prev.flyingCards, ...newFlying],
      buildMode: 'none',
      confirmTarget: null,
    });
  },

  updatePresence: (players, stateVersion, spectatorCount) =>
    set((prev) =>
      prev.gameState
        ? { gameState: { ...prev.gameState, players, stateVersion }, spectatorCount }
        : { spectatorCount },
    ),

  setBotStatus: (botId, thinking, banter) => {
    const banterId = banter ? `${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : null;
    set((prev) => {
      const nextThinking = { ...prev.botThinkingById };
      if (thinking) nextThinking[botId] = true;
      else delete nextThinking[botId];

      const nextBanter = { ...prev.botBanterById };
      if (banter && banterId) {
        nextBanter[botId] = { id: banterId, text: banter };
      }
      return {
        botThinkingById: nextThinking,
        botBanterById: nextBanter,
      };
    });

    if (banter && banterId) {
      setTimeout(() => {
        set((prev) => {
          if (prev.botBanterById[botId]?.id !== banterId) return prev;
          const next = { ...prev.botBanterById };
          delete next[botId];
          return { botBanterById: next };
        });
      }, 7500);
    }
  },

  addToast: (text, tone = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  markDiceSettled: () => set({ diceVisualSettled: true }),
  setBuildMode: (buildMode) => set({ buildMode, confirmTarget: null }),
  setConfirmTarget: (confirmTarget) => set({ confirmTarget }),
  setDockTab: (dockTab) => set({ dockTab }),
  setDevModal: (devModal) => set({ devModal }),
  clearBoughtDevReveal: () => set({ boughtDevReveal: null }),
  clearMonopolyBanner: () => set({ monopolyBanner: null }),
  clearStealReveal: () => set({ stealReveal: null }),
  clearTradeExchangeAnim: () => set({ tradeExchangeAnim: null }),
  clearTradeOfferBanner: () => set({ tradeOfferBanner: null }),

  updateUiSettings: (partial) =>
    set((s) => {
      const next = { ...s.uiSettings, ...partial };
      saveSettings(next);
      return { uiSettings: next };
    }),

  resetSession: () =>
    set({
      selfId: null,
      role: 'player',
      spectatorCount: 0,
      llmBotsAvailable: false,
      maxLlmBots: 2,
      botThinkingById: {},
      botBanterById: {},
      gameState: null,
      wsStatus: 'idle',
      authError: null,
      disconnectedSeats: [],
      turnCollections: {},
      turnActions: {},
      bankTradeAnnouncement: null,
      tradeExchangeAnim: null,
      tradeOfferBanner: null,
      stealReveal: null,
      orderRollWinner: null,
    }),
}));
