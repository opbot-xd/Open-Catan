import type {
  ClientGameState,
  ClientStatePatch,
  DevCardInstance,
  DiceRollInfo,
  GameEvent,
  PlayerColor,
  Resource,
  ResourceCounts,
} from '@catan/shared';

export interface ToastItem {
  id: string;
  text: string;
  tone: 'info' | 'error' | 'success' | 'warn';
}

export interface DisconnectedSeatSummary {
  id: string;
  name: string;
  color: PlayerColor;
}

export type ConfirmTargetKind =
  | 'setupSettlement'
  | 'settlement'
  | 'city'
  | 'freeRoad'
  | 'robber';

export interface ConfirmTarget {
  kind: ConfirmTargetKind;
  id: string;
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

export interface TradeExchangeAnim {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  give: Partial<ResourceCounts>;
  get: Partial<ResourceCounts>;
}

export interface TradeOfferBanner {
  id: string;
  fromPlayerId: string;
  toPlayerIds: string[] | null;
  give: Partial<ResourceCounts>;
  get: Partial<ResourceCounts>;
}

export interface GameStore {
  wsStatus: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  rttMs: number | null;
  /** 'spectator' sessions are read-only observers with no seat. */
  role: 'player' | 'spectator';
  spectatorCount: number;
  selfId: string | null;
  llmBotsAvailable: boolean;
  maxLlmBots: number;
  botThinkingById: Record<string, boolean>;
  botBanterById: Record<string, { id: string; text: string }>;
  authError: string | null;
  disconnectedSeats: DisconnectedSeatSummary[];
  gameState: ClientGameState | null;
  turnDeadline: number | null;
  sbpDeadline: number | null;

  // Dice & visual queue
  activeDiceAnim: DiceRollInfo | null;
  diceVisualSettled: boolean;
  boardShakeTrigger: number;
  longestRoadShimmerUntil: number;
  turnOrderRevealUntil: number;
  orderRollWinner: { winnerId: string; total: number } | null;
  flyingCards: FlyingCardAnim[];
  turnCollections: Record<string, Partial<Record<Resource, number>>>;
  turnActions: Record<string, TurnPlayerActions>;
  bankTradeAnnouncement: BankTradeAnnouncement | null;
  tradeExchangeAnim: TradeExchangeAnim | null;
  tradeOfferBanner: TradeOfferBanner | null;
  monopolyBanner: { playerId: string; resource: Resource; totalTaken: number } | null;
  boughtDevReveal: DevCardInstance | null;
  stealReveal: StealReveal | null;

  // UI state
  buildMode: 'none' | 'road' | 'settlement' | 'city';
  confirmTarget: ConfirmTarget | null;
  dockTab: 'trade' | 'bank';
  devModal: 'none' | 'yearOfPlenty' | 'monopoly';
  toasts: ToastItem[];
  uiSettings: UiSettings;

  // Actions
  setWsStatus: (s: GameStore['wsStatus']) => void;
  setRttMs: (rtt: number) => void;
  setAuthError: (reason: string | null, seats?: DisconnectedSeatSummary[]) => void;
  applyWelcome: (payload: {
    playerId: string | null;
    role: 'player' | 'spectator';
    spectatorCount: number;
    state: ClientGameState;
    llmBotsAvailable?: boolean;
    maxLlmBots?: number;
  }) => void;
  setBotStatus: (botId: string, thinking: boolean, banter?: string) => void;
  applySnapshot: (payload: {
    state: ClientGameState;
    turnDeadline: number | null;
    sbpDeadline: number | null;
  }) => void;
  applyEvents: (payload: {
    events: GameEvent[];
    patch: ClientStatePatch;
    turnDeadline: number | null;
    sbpDeadline: number | null;
  }) => void;
  updatePresence: (
    players: ClientGameState['players'],
    stateVersion: number,
    spectatorCount: number,
  ) => void;
  addToast: (text: string, tone?: ToastItem['tone']) => void;
  markDiceSettled: () => void;
  setBuildMode: (mode: GameStore['buildMode']) => void;
  setConfirmTarget: (target: GameStore['confirmTarget']) => void;
  setDockTab: (tab: GameStore['dockTab']) => void;
  setDevModal: (m: GameStore['devModal']) => void;
  clearBoughtDevReveal: () => void;
  clearMonopolyBanner: () => void;
  clearStealReveal: () => void;
  clearTradeExchangeAnim: () => void;
  clearTradeOfferBanner: () => void;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
  resetSession: () => void;
}
