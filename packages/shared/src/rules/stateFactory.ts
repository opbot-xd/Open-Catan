import {
  getBoardConfig,
  STANDARD_BOARD_MAX_PLAYERS,
} from '../board/config.js';
import { generateBoard } from '../board/generator.js';
import { createRng, shuffle } from '../rng.js';
import type {
  BoardSize,
  BotKind,
  DevCardType,
  GameEvent,
  GameState,
  LobbySettings,
  PlayedDevCardCounts,
  PlayerColor,
  PlayerState,
  ResourceCounts,
} from '../types.js';

export function emptyResourceCounts(): ResourceCounts {
  return { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
}

export function emptyPlayedDevCards(): PlayedDevCardCounts {
  return { knight: 0, roadBuilding: 0, yearOfPlenty: 0, monopoly: 0 };
}

export function fullBankCounts(boardSize: BoardSize = 'large'): ResourceCounts {
  const count = getBoardConfig(boardSize).bankInitialCount;
  return {
    lumber: count,
    brick: count,
    wool: count,
    grain: count,
    ore: count,
  };
}

export function createInitialDevDeck(seed: string, boardSize: BoardSize = 'large'): DevCardType[] {
  const composition = getBoardConfig(boardSize).devDeckComposition;
  const cards: DevCardType[] = [];
  for (const [type, count] of Object.entries(composition) as Array<[DevCardType, number]>) {
    for (let i = 0; i < count; i++) cards.push(type);
  }
  return shuffle(cards, createRng(seed));
}

export function createDefaultSettings(boardSeed = 'catan-1', minPlayers = 3): LobbySettings {
  return {
    targetVP: 10,
    sbpEnabled: false,
    sbpDurationSec: 30,
    sbpAllowMaritime: true,
    sbpAllowPlayDevCards: true,
    turnTimerSec: 0,
    balancedBoard: true,
    boardSize: 'large',
    boardSeed,
    minPlayers,
    showBankStats: false,
  };
}

export function createPlayerState(
  id: string,
  seatIndex: number,
  name: string,
  color: PlayerColor,
  isHost: boolean,
  isBot = false,
  botKind?: BotKind,
): PlayerState {
  return {
    id,
    seatIndex,
    name,
    color,
    ready: isBot,
    isHost: isBot ? false : isHost,
    isBot,
    ...(isBot ? { botKind: botKind ?? 'smart' } : {}),
    connected: true,
    disconnectedAt: null,
    autoCollect: true,
    resources: emptyResourceCounts(),
    devCards: [],
    playedKnights: 0,
    playedDevCards: emptyPlayedDevCards(),
    playedDevThisTurn: false,
    pieces: { settlements: [], cities: [], roads: [] },
    pendingClaims: emptyResourceCounts(),
    pendingClaimSources: {},
  };
}

export function createLobbyState(settings: LobbySettings): GameState {
  const boardSize: BoardSize = settings.boardSize ?? 'large';
  const normalizedSettings: LobbySettings = {
    ...settings,
    boardSize,
    showBankStats: Boolean(settings.showBankStats),
  };
  const board = generateBoard(normalizedSettings.boardSeed, {
    balanced: normalizedSettings.balancedBoard,
    size: boardSize,
  });
  const desertHex = board.hexOrder.find((id) => board.hexes[id].terrain === 'desert') ?? board.hexOrder[0];
  return {
    stateVersion: 1,
    phase: 'lobby',
    returnPhase: null,
    settings: normalizedSettings,
    board,
    players: {},
    turnOrder: [],
    turnIndex: 0,
    turnNumber: 0,
    orderRoll: null,
    setup: null,
    lastRoll: null,
    discardRequired: {},
    robberHexId: desertHex,
    robberCandidates: [],
    roadBuildingRemaining: 0,
    sbpQueue: [],
    sbpIndex: 0,
    sbpOwnerId: null,
    bank: fullBankCounts(boardSize),
    devDeck: [],
    tradeOffers: [],
    longestRoadHolder: null,
    longestRoadLength: 0,
    largestArmyHolder: null,
    largestArmyCount: 0,
    winnerId: null,
    stats: {
      rollHistogram: {},
      resourcesProduced: {},
      robberHits: {},
      tradesCompleted: 0,
      totalTurns: 0,
    },
  };
}

export function startGameState(
  lobby: GameState,
  turnOrder: string[],
  devDeckSeed: string,
  robberPickIndex = 0,
  useOrderRoll = false,
): { state: GameState; events: GameEvent[] } {
  const state = structuredClone(lobby);
  state.settings.boardSize = state.settings.boardSize ?? 'large';
  state.settings.showBankStats = Boolean(state.settings.showBankStats);
  if (turnOrder.length > STANDARD_BOARD_MAX_PLAYERS && state.settings.boardSize === 'standard') {
    state.settings.boardSize = 'large';
    state.board = generateBoard(state.settings.boardSeed, {
      balanced: state.settings.balancedBoard,
      size: 'large',
    });
  }
  const boardSize = state.settings.boardSize;
  const deserts = state.board.hexOrder.filter((id) => state.board.hexes[id].terrain === 'desert');
  const robberHexId = deserts[robberPickIndex % deserts.length] ?? state.board.hexOrder[0];

  const enableOrderRoll = useOrderRoll && turnOrder.length > 1;
  if (turnOrder.length < 4) {
    state.settings.sbpEnabled = false;
  }
  state.phase = enableOrderRoll ? 'order_roll' : 'setup';
  state.returnPhase = null;
  state.turnOrder = turnOrder.slice();
  state.turnIndex = 0;
  state.turnNumber = 1;
  state.orderRoll = enableOrderRoll
    ? {
        round: 1,
        contenders: turnOrder.slice(),
        rollerIndex: 0,
        rolls: {},
        lastTiedTotal: null,
      }
    : null;
  state.setup = enableOrderRoll
    ? null
    : {
        round: 1,
        step: 'settlement',
        orderIndex: 0,
        lastSettlementVertexId: null,
      };
  state.lastRoll = null;
  state.discardRequired = {};
  state.robberHexId = robberHexId;
  state.robberCandidates = [];
  state.roadBuildingRemaining = 0;
  state.sbpQueue = [];
  state.sbpIndex = 0;
  state.sbpOwnerId = null;
  state.bank = fullBankCounts(boardSize);
  state.devDeck = createInitialDevDeck(devDeckSeed, boardSize);
  state.tradeOffers = [];
  state.longestRoadHolder = null;
  state.longestRoadLength = 0;
  state.largestArmyHolder = null;
  state.largestArmyCount = 0;
  state.winnerId = null;
  state.stats = {
    rollHistogram: {},
    resourcesProduced: {},
    robberHits: {},
    tradesCompleted: 0,
    totalTurns: 0,
  };

  for (const pId of Object.keys(state.players)) {
    const p = state.players[pId];
    p.resources = emptyResourceCounts();
    p.devCards = [];
    p.playedKnights = 0;
    p.playedDevCards = emptyPlayedDevCards();
    p.playedDevThisTurn = false;
    p.pieces = { settlements: [], cities: [], roads: [] };
    p.pendingClaims = emptyResourceCounts();
    p.pendingClaimSources = {};
    state.stats.resourcesProduced[pId] = emptyResourceCounts();
    state.stats.robberHits[pId] = 0;
  }

  state.stateVersion++;
  return {
    state,
    events: [{ type: 'gameStarted', turnOrder: state.turnOrder.slice(), robberHexId }],
  };
}
