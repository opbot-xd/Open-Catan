import type {
  ChatItem,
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
  tradeExchangeAnim: TradeExchangeAnim | null;
  tradeOfferBanner: TradeOfferBanner | null;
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
  clearTradeExchangeAnim: () => void;
  clearTradeOfferBanner: () => void;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
  resetSession: () => void;
}
