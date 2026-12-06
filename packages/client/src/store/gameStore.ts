import { create } from 'zustand';
import { applyClientPatch } from '@catan/shared';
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
  selfId: null,
  authError: null,
  disconnectedSeats: [],
  gameState: null,
  turnDeadline: null,
  sbpDeadline: null,

  activeDiceAnim: null,
  diceVisualSettled: true,
  diceShakeTrigger: 0,
  boardShakeTrigger: 0,
  robberAnimTrigger: 0,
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
  tradeCounterTarget: null,
  toasts: [],
  eventFeed: [],
  chatMessages: [],
  emojiBursts: [],
  uiSettings: loadSavedSettings(),

  setWsStatus: (wsStatus) => set({ wsStatus }),
  setRttMs: (rttMs) => set({ rttMs }),
  setAuthError: (authError, disconnectedSeats = []) => set({ authError, disconnectedSeats }),

  applyWelcome: ({ playerId, state, chatHistory }) =>
    set({
      selfId: playerId,
      gameState: state,
      chatMessages: chatHistory,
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

  applySnapshot: ({ state, turnDeadline, sbpDeadline }) =>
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
        turnOrderRevealUntil: wasLobby && nowSetup ? Date.now() + 3500 : prev.turnOrderRevealUntil,
      };
    }),

  applyEvents: ({ events, patch, turnDeadline, sbpDeadline }) => {
    const prev = get();
    if (!prev.gameState) return;
    const nextState = applyClientPatch(prev.gameState, patch);
    const { newLogs, newFlying, patchFields } = processGameEvents(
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
      eventFeed: [...prev.eventFeed, ...newLogs].slice(-120),
      buildMode: 'none',
      confirmTarget: null,
    });
  },

  updatePresence: (players, stateVersion) =>
    set((prev) =>
      prev.gameState
        ? { gameState: { ...prev.gameState, players, stateVersion } }
        : prev,
    ),

  addToast: (text, tone = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3600);
  },

  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  addChatMessage: (msg) =>
    set((s) => ({ chatMessages: [...s.chatMessages.slice(-99), msg] })),

  addEmojiBurst: (playerId, emoji) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ emojiBursts: [...s.emojiBursts, { id, playerId, emoji }] }));
    setTimeout(() => {
      set((s) => ({ emojiBursts: s.emojiBursts.filter((e) => e.id !== id) }));
    }, 2200);
  },

  markDiceSettled: () => set({ diceVisualSettled: true }),
  triggerDiceShake: () => set((s) => ({ diceShakeTrigger: s.diceShakeTrigger + 1 })),
  setBuildMode: (buildMode) => set({ buildMode, confirmTarget: null }),
  setConfirmTarget: (confirmTarget) => set({ confirmTarget }),
  setDockTab: (dockTab) => set({ dockTab }),
  setDevModal: (devModal) => set({ devModal }),
  clearBoughtDevReveal: () => set({ boughtDevReveal: null }),
  clearMonopolyBanner: () => set({ monopolyBanner: null }),
  clearStealReveal: () => set({ stealReveal: null }),
  clearBankTradeAnnouncement: () => set({ bankTradeAnnouncement: null }),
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
