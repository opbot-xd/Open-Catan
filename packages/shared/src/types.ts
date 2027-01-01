export type Resource = 'lumber' | 'brick' | 'wool' | 'grain' | 'ore';

export type Terrain = 'forest' | 'hills' | 'pasture' | 'fields' | 'mountains' | 'desert';

export type PlayerColor =
  | 'red'
  | 'blue'
  | 'orange'
  | 'white'
  | 'green'
  | 'brown'
  | 'purple'
  | 'pink'
  | 'teal'
  | 'black';

export type DevCardType = 'knight' | 'vp' | 'roadBuilding' | 'yearOfPlenty' | 'monopoly';

export type HarborType = 'generic' | Resource;

export type BoardSize = 'standard' | 'large';

export type ResourceCounts = Record<Resource, number>;

export interface HexCoord {
  q: number;
  r: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface HexTile {
  id: string;
  q: number;
  r: number;
  center: Point2D;
  terrain: Terrain;
  numberToken: number | null;
}

export interface Vertex {
  id: string;
  x: number;
  y: number;
}

export interface Edge {
  id: string;
  v1: string;
  v2: string;
}

export interface Harbor {
  id: string;
  edgeId: string;
  v1: string;
  v2: string;
  type: HarborType;
  outwardNormal: Point2D;
}

export interface BoardData {
  size: BoardSize;
  seed: string;
  balanced: boolean;
  hexes: Record<string, HexTile>;
  hexOrder: string[];
  vertices: Record<string, Vertex>;
  vertexOrder: string[];
  edges: Record<string, Edge>;
  edgeOrder: string[];
  harbors: Harbor[];
  coastalEdges: string[];
  hexToVertices: Record<string, string[]>;
  hexToNeighbors: Record<string, string[]>;
  vertexToHexes: Record<string, string[]>;
  vertexToEdges: Record<string, string[]>;
  vertexToVertices: Record<string, string[]>;
  edgeToVertices: Record<string, [string, string]>;
  edgeToHexes: Record<string, string[]>;
}

export interface DevCardInstance {
  id: string;
  type: DevCardType;
  boughtTurn: number;
}

export type PlayableDevCardType = 'knight' | 'roadBuilding' | 'yearOfPlenty' | 'monopoly';
export type PlayedDevCardCounts = Record<PlayableDevCardType, number>;

export interface LobbySettings {
  targetVP: number; // 8..12, default 10
  sbpEnabled: boolean; // default true
  sbpDurationSec: number; // 10..90, default 30
  sbpAllowMaritime: boolean; // default false
  sbpAllowPlayDevCards: boolean; // default true
  turnTimerSec: number; // 0 (off) | 60 | 90 | 120
  balancedBoard: boolean; // default true
  boardSize: BoardSize; // default 'large'
  boardSeed: string;
  minPlayers: number; // default 3 (or DEBUG_MIN_PLAYERS)
  showBankStats: boolean; // default false
}

export interface PlayerPieces {
  settlements: string[]; // vertexIds
  cities: string[]; // vertexIds
  roads: string[]; // edgeIds
}

export type BotKind = 'smart' | 'llm';

export interface PlayerState {
  id: string;
  seatIndex: number;
  name: string;
  color: PlayerColor;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
  botKind?: BotKind;
  connected: boolean;
  disconnectedAt: number | null;
  autoCollect: boolean;
  resources: ResourceCounts;
  devCards: DevCardInstance[];
  playedKnights: number;
  playedDevCards: PlayedDevCardCounts;
  playedDevThisTurn: boolean;
  pieces: PlayerPieces;
  pendingClaims: ResourceCounts;
  pendingClaimSources: Record<string, Partial<ResourceCounts>>; // hexId -> resource -> amount
}

export interface PublicPlayerState {
  id: string;
  seatIndex: number;
  name: string;
  color: PlayerColor;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
  botKind?: BotKind;
  connected: boolean;
  disconnectedAt: number | null;
  autoCollect: boolean;
  resourceCount: number;
  devCardCount: number;
  playedKnights: number;
  playedDevCards: PlayedDevCardCounts;
  playedDevThisTurn: boolean;
  pieces: PlayerPieces;
  pendingClaimCount: number;
  // Revealed only on gameover
  revealedVPCards?: number;
}

export interface TradeOffer {
  id: string;
  fromPlayerId: string;
  toPlayerIds: string[] | null; // null = all other players
  give: Partial<ResourceCounts>;
  get: Partial<ResourceCounts>;
  declinedBy: string[];
  interestedBy: string[];
  createdAt: number;
}

export type GamePhase =
  | 'lobby'
  | 'order_roll'
  | 'setup'
  | 'roll'
  | 'discard'
  | 'robber_move'
  | 'robber_steal'
  | 'main'
  | 'road_building'
  | 'sbp'
  | 'gameover';

export interface OrderRollEntry {
  d1: number;
  d2: number;
  total: number;
}

export interface OrderRollState {
  round: number;
  contenders: string[];
  rollerIndex: number;
  rolls: Record<string, OrderRollEntry>;
  lastTiedTotal: number | null;
}

export interface SetupState {
  round: 1 | 2;
  step: 'settlement' | 'road';
  orderIndex: number;
  lastSettlementVertexId: string | null;
}

export interface DiceRollInfo {
  rollId: string;
  seed: string;
  d1: number;
  d2: number;
  total: number;
  rollerId: string;
}

export interface GameStats {
  rollHistogram: Record<number, number>;
  resourcesProduced: Record<string, ResourceCounts>;
  robberHits: Record<string, number>;
  tradesCompleted: number;
  totalTurns: number;
}

export interface GameState {
  stateVersion: number;
  phase: GamePhase;
  returnPhase: 'roll' | 'main' | 'sbp' | null;
  settings: LobbySettings;
  board: BoardData;
  players: Record<string, PlayerState>;
  turnOrder: string[];
  turnIndex: number;
  turnNumber: number;
  orderRoll: OrderRollState | null;
  setup: SetupState | null;
  lastRoll: DiceRollInfo | null;
  discardRequired: Record<string, number>;
  robberHexId: string;
  robberCandidates: string[];
  roadBuildingRemaining: number;
  sbpQueue: string[];
  sbpIndex: number;
  sbpOwnerId: string | null;
  bank: ResourceCounts;
  devDeck: DevCardType[];
  tradeOffers: TradeOffer[];
  longestRoadHolder: string | null;
  longestRoadLength: number;
  largestArmyHolder: string | null;
  largestArmyCount: number;
  winnerId: string | null;
  stats: GameStats;
}

export interface ClientGameState {
  stateVersion: number;
  phase: GamePhase;
  returnPhase: 'roll' | 'main' | 'sbp' | null;
  settings: LobbySettings;
  board: BoardData;
  players: Record<string, PublicPlayerState>;
  self: PlayerState | null;
  turnOrder: string[];
  turnIndex: number;
  turnNumber: number;
  orderRoll: OrderRollState | null;
  setup: SetupState | null;
  lastRoll: DiceRollInfo | null;
  discardRequired: Record<string, number>;
  robberHexId: string;
  robberCandidates: string[];
  roadBuildingRemaining: number;
  sbpQueue: string[];
  sbpIndex: number;
  sbpOwnerId: string | null;
  bank: ResourceCounts;
  devDeckCount: number;
  tradeOffers: TradeOffer[];
  longestRoadHolder: string | null;
  longestRoadLength: number;
  largestArmyHolder: string | null;
  largestArmyCount: number;
  winnerId: string | null;
  stats: GameStats;
}

export type GameAction =
  | { type: 'placeSetupSettlement'; vertexId: string }
  | { type: 'placeSetupRoad'; edgeId: string }
  | { type: 'rollDice' }
  | { type: 'claimResource'; resource: Resource }
  | { type: 'claimAll' }
  | { type: 'discardCards'; resources: Partial<ResourceCounts> }
  | { type: 'moveRobber'; hexId: string }
  | { type: 'stealCard'; victimId: string }
  | { type: 'buildRoad'; edgeId: string }
  | { type: 'buildSettlement'; vertexId: string }
  | { type: 'buildCity'; vertexId: string }
  | { type: 'buyDevCard' }
  | { type: 'playKnight' }
  | { type: 'playRoadBuilding' }
  | { type: 'placeFreeRoad'; edgeId: string }
  | { type: 'playYearOfPlenty'; resources: [Resource, Resource] }
  | { type: 'playMonopoly'; resource: Resource }
  | { type: 'maritimeTrade'; giveResource: Resource; giveAmount: number; getResource: Resource }
  | { type: 'offerTrade'; toPlayerIds: string[] | null; give: Partial<ResourceCounts>; get: Partial<ResourceCounts> }
  | { type: 'acceptTrade'; offerId: string }
  | { type: 'declineTrade'; offerId: string }
  | { type: 'cancelTrade'; offerId: string }
  | { type: 'markTradeInterested'; offerId: string }
  | { type: 'endTurn' }
  | { type: 'passSbp' };

export type GameEvent =
  | { type: 'gameStarted'; turnOrder: string[]; robberHexId: string }
  | {
      type: 'orderDiceRolled';
      playerId: string;
      round: number;
      roll: DiceRollInfo;
      tieBreakerContenders?: string[];
      winnerId?: string;
      winningTotal?: number;
      finalTurnOrder?: string[];
    }
  | { type: 'setupSettlementPlaced'; playerId: string; vertexId: string; granted?: Partial<ResourceCounts> }
  | { type: 'setupRoadPlaced'; playerId: string; edgeId: string }
  | { type: 'diceRolled'; roll: DiceRollInfo; expiredClaims?: Record<string, Partial<ResourceCounts>> }
  | { type: 'productionReserved'; entitlements: Record<string, Partial<ResourceCounts>>; shortages: Resource[] }
  | { type: 'resourceClaimed'; playerId: string; resource: Resource; amount: number; auto?: boolean }
  | { type: 'discardRequired'; required: Record<string, number> }
  | { type: 'cardsDiscarded'; playerId: string; count: number; resources?: Partial<ResourceCounts> }
  | { type: 'robberMoved'; playerId: string; hexId: string; candidates: string[] }
  | { type: 'cardStolen'; thiefId: string; victimId: string; resource?: Resource }
  | { type: 'roadBuilt'; playerId: string; edgeId: string; free?: boolean }
  | { type: 'settlementBuilt'; playerId: string; vertexId: string }
  | { type: 'cityBuilt'; playerId: string; vertexId: string }
  | { type: 'devCardBought'; playerId: string; card?: DevCardInstance }
  | { type: 'devCardPlayed'; playerId: string; cardType: DevCardType }
  | { type: 'yearOfPlentyTaken'; playerId: string; resources: Resource[] }
  | { type: 'monopolyClaimed'; playerId: string; resource: Resource; totalTaken: number; fromPlayers: Record<string, number> }
  | { type: 'maritimeTraded'; playerId: string; giveResource: Resource; giveAmount: number; getResource: Resource }
  | { type: 'tradeOffered'; offer: TradeOffer }
  | { type: 'tradeAccepted'; offerId: string; fromPlayerId: string; toPlayerId: string }
  | { type: 'tradeDeclined'; offerId: string; playerId: string }
  | { type: 'tradeCancelled'; offerId: string }
  | { type: 'tradeInterested'; offerId: string; playerId: string }
  | { type: 'longestRoadChanged'; holderId: string | null; length: number }
  | { type: 'largestArmyChanged'; holderId: string | null; count: number }
  | { type: 'sbpStarted'; ownerId: string; queue: string[] }
  | { type: 'sbpAdvanced'; playerId: string | null }
  | { type: 'turnStarted'; playerId: string; turnNumber: number }
  | { type: 'gameWon'; winnerId: string; vpBreakdown: Record<string, number> };

export interface ActionRngContext {
  rollDice?: () => { d1: number; d2: number; seed: string; rollId: string };
  pickIndex?: (len: number) => number;
  nextId?: () => string;
}
