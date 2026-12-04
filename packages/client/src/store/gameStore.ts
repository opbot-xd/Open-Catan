import { create } from 'zustand';
import {
  applyClientPatch,
  type ChatItem,
  type ClientGameState,
  type ClientStatePatch,
  type DevCardInstance,
  type DiceRollInfo,
  type GameEvent,
  type PlayerColor,
  type Resource,
} from '@catan/shared';
import { RESOURCE_LABEL } from '../utils/resourceLabels.js';

export interface ToastItem {
  id: string;
  text: string;
  tone: 'info' | 'error' | 'success' | 'warn';
}

export interface LogEntry {
  id: string;
  ts: number;
  text: string;
  color?: PlayerColor;
}

export interface DisconnectedSeatSummary {
  id: string;
  name: string;
  color: PlayerColor;
}

export interface UiSettings {
  confirmCitiesAndRoads: boolean;
  holdToShakeDice: boolean;
  colorblindMode: boolean;
  highContrast: boolean;
  soundMuted: boolean;
  soundVolume: number;
}

export interface FlyingCardAnim {
  id: string;
  resource: Resource;
}

export interface EmojiBurst {
  id: string;
  playerId: string;
  emoji: string;
}

export interface StealReveal {
  id: string;
  thiefId: string;
  victimId: string;
  resource?: Resource;
}

export interface TurnPlayerActions {
  roads: number;
  settlements: number;
  cities: number;
  devBought: number;
  devPlayed: string[];
}

export interface BankTradeAnnouncement {
  id: string;
  playerId: string;
  giveResource: Resource;
  giveAmount: number;
  getResource: Resource;
}

interface GameStore {
  wsStatus: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  rttMs: number | null;
  selfId: string | null;
  authError: string | null;
  disconnectedSeats: DisconnectedSeatSummary[];
  gameState: ClientGameState | null;
  turnDeadline: number | null;
  sbpDeadline: number | null;

  // Dice & visual queue
  activeDiceAnim: DiceRollInfo | null;
  diceVisualSettled: boolean;
  diceShakeTrigger: number;
  boardShakeTrigger: number;
  robberAnimTrigger: number;
  longestRoadShimmerUntil: number;
  turnOrderRevealUntil: number;
  orderRollWinner: { winnerId: string; total: number } | null;
  flyingCards: FlyingCardAnim[];
  turnCollections: Record<string, Partial<Record<Resource, number>>>;
  turnActions: Record<string, TurnPlayerActions>;
  bankTradeAnnouncement: BankTradeAnnouncement | null;
  monopolyBanner: { playerId: string; resource: Resource; totalTaken: number } | null;
  boughtDevReveal: DevCardInstance | null;
  stealReveal: StealReveal | null;

  // UI state
  buildMode: 'none' | 'road' | 'settlement' | 'city';
  confirmTarget: { kind: 'city' | 'freeRoad'; id: string } | null;
  dockTab: 'trade' | 'bank';
  devModal: 'none' | 'yearOfPlenty' | 'monopoly';
  tradeCounterTarget: string | null;
  toasts: ToastItem[];
  eventFeed: LogEntry[];
  chatMessages: ChatItem[];
  emojiBursts: EmojiBurst[];
  uiSettings: UiSettings;

  // Actions
  setWsStatus: (s: GameStore['wsStatus']) => void;
  setRttMs: (rtt: number) => void;
  setAuthError: (reason: string | null, seats?: DisconnectedSeatSummary[]) => void;
  applyWelcome: (payload: {
    playerId: string;
    state: ClientGameState;
    chatHistory: ChatItem[];
  }) => void;
  applySnapshot: (payload: {
    state: ClientGameState;
    turnDeadline: number | null;
    sbpDeadline: number | null;
  }) => void;
  applyEvents: (payload: {
    stateVersion: number;
    events: GameEvent[];
    patch: ClientStatePatch;
    turnDeadline: number | null;
    sbpDeadline: number | null;
  }) => void;
  updatePresence: (players: ClientGameState['players'], stateVersion: number) => void;
  addToast: (text: string, tone?: ToastItem['tone']) => void;
  removeToast: (id: string) => void;
  addChatMessage: (msg: ChatItem) => void;
  addEmojiBurst: (playerId: string, emoji: string) => void;
  markDiceSettled: () => void;
  triggerDiceShake: () => void;
  setBuildMode: (mode: GameStore['buildMode']) => void;
  setConfirmTarget: (target: GameStore['confirmTarget']) => void;
  setDockTab: (tab: GameStore['dockTab']) => void;
  setDevModal: (m: GameStore['devModal']) => void;
  clearBoughtDevReveal: () => void;
  clearMonopolyBanner: () => void;
  clearStealReveal: () => void;
  clearBankTradeAnnouncement: () => void;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
  resetSession: () => void;
}

const SETTINGS_STORAGE_KEY = 'catan_ui_settings_v1';

function loadSavedSettings(): UiSettings {
  const defaults: UiSettings = {
    confirmCitiesAndRoads: true,
    holdToShakeDice: true,
    colorblindMode: false,
    highContrast: false,
    soundMuted: false,
    soundVolume: 0.75,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaults;
}

function formatEventToText(ev: GameEvent, state: ClientGameState): { text: string; color?: PlayerColor } | null {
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

export type SoundTriggerCallback = (event: GameEvent, selfId: string | null) => void;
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
        orderRollWinner: resetOrderWinner ? null : prev.orderRollWinner,
        turnOrderRevealUntil: wasLobby && nowSetup ? Date.now() + 3500 : prev.turnOrderRevealUntil,
      };
    }),

  applyEvents: ({ events, patch, turnDeadline, sbpDeadline }) => {
    const prev = get();
    if (!prev.gameState) return;
    const nextState = applyClientPatch(prev.gameState, patch);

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

  updateUiSettings: (partial) =>
    set((s) => {
      const next = { ...s.uiSettings, ...partial };
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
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
      stealReveal: null,
      orderRollWinner: null,
    }),
}));
