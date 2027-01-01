import crypto from 'node:crypto';
import {
  createLobbyState,
  createPlayerState,
  fullBankCounts,
  generateBoard,
  PLAYER_COLORS,
  STANDARD_BOARD_MAX_PLAYERS,
  type BoardSize,
  type BotKind,
  type GameState,
  type LobbySettings,
  type PlayerColor,
} from '@catan/shared';
import { pickRandomDesertHex } from './rng.js';
import type { DisconnectedSeatSummary } from './types.js';

const BOT_NAMES = [
  'Atlas',
  'Cleo',
  'Magnus',
  'Nova',
  'Orion',
  'Vega',
  'Zara',
  'Kael',
] as const;

const LLM_BOT_NAMES = [
  'Gemini Aria',
  'Gemini Rex',
  'Gemini Lyra',
  'Gemini Sol',
] as const;

export function getDisconnectedSeatsSummary(state: GameState): DisconnectedSeatSummary[] {
  return Object.values(state.players)
    .filter((p) => !p.connected && !p.isBot)
    .sort((a, b) => a.seatIndex - b.seatIndex)
    .map((p) => ({ id: p.id, name: p.name, color: p.color }));
}

export function createNewSeat(
  state: GameState,
  tokensByPlayerId: Record<string, string>,
  requestedName?: string,
): string {
  const seats = Object.values(state.players);
  const usedSeats = new Set(seats.map((s) => s.seatIndex));
  let seatIndex = 0;
  while (usedSeats.has(seatIndex)) seatIndex++;

  const usedColors = new Set(seats.map((s) => s.color));
  const color: PlayerColor =
    PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[seatIndex % PLAYER_COLORS.length];

  const playerId = `p_${crypto.randomUUID().slice(0, 8)}`;
  const token = crypto.randomUUID();
  const isHost = !seats.some((s) => s.isHost && !s.isBot);
  const cleanName = (requestedName || '').trim().slice(0, 24) || `Player ${seatIndex + 1}`;

  state.players[playerId] = createPlayerState(playerId, seatIndex, cleanName, color, isHost, false);
  tokensByPlayerId[playerId] = token;
  state.stateVersion++;
  return playerId;
}

export function createNewBotSeat(
  state: GameState,
  requestedName?: string,
  botKind: BotKind = 'smart',
): string {
  const seats = Object.values(state.players);
  const usedSeats = new Set(seats.map((s) => s.seatIndex));
  let seatIndex = 0;
  while (usedSeats.has(seatIndex)) seatIndex++;

  const usedColors = new Set(seats.map((s) => s.color));
  const color: PlayerColor =
    PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[seatIndex % PLAYER_COLORS.length];

  const usedNames = new Set(seats.map((s) => s.name.trim().toLowerCase()));
  const trimmedReq = (requestedName || '').trim().slice(0, 24);
  let botName = trimmedReq;
  if (!botName) {
    const pool = botKind === 'llm' ? LLM_BOT_NAMES : BOT_NAMES;
    botName =
      pool.find((n) => !usedNames.has(n.toLowerCase())) ??
      `${botKind === 'llm' ? 'Gemini' : 'Bot'} ${seats.filter((s) => s.isBot).length + 1}`;
  }

  const botId = `bot_${crypto.randomUUID().slice(0, 8)}`;
  state.players[botId] = createPlayerState(botId, seatIndex, botName, color, false, true, botKind);
  state.stateVersion++;
  return botId;
}

export function removeBotSeat(state: GameState, seatId: string): boolean {
  if (state.phase !== 'lobby') return false;
  const target = state.players[seatId];
  if (!target || !target.isBot) return false;
  delete state.players[seatId];
  state.stateVersion++;
  return true;
}

export function enforceBoardSizeForPlayerCount(state: GameState): boolean {
  if (
    state.phase === 'lobby' &&
    state.settings.boardSize === 'standard' &&
    Object.keys(state.players).length > STANDARD_BOARD_MAX_PLAYERS
  ) {
    state.settings.boardSize = 'large';
    state.board = generateBoard(state.settings.boardSeed, {
      balanced: state.settings.balancedBoard,
      size: 'large',
    });
    state.robberHexId = pickRandomDesertHex(state.board);
    state.bank = fullBankCounts('large');
    return true;
  }
  return false;
}

export function applyLobbySettings(
  state: GameState,
  settingsPatch: Partial<LobbySettings>,
): boolean {
  const prevBalanced = state.settings.balancedBoard;
  const prevSeed = state.settings.boardSeed;
  const prevBoardSize = state.settings.boardSize ?? 'large';
  const nextSettings = { ...state.settings, ...settingsPatch };
  const playerCount = Object.keys(state.players).length;
  if (playerCount < 4) {
    nextSettings.sbpEnabled = false;
  }
  if (nextSettings.boardSize === 'standard' && playerCount > STANDARD_BOARD_MAX_PLAYERS) {
    nextSettings.boardSize = 'large';
  }
  state.settings = nextSettings;

  const boardChanged =
    state.settings.balancedBoard !== prevBalanced ||
    state.settings.boardSeed !== prevSeed ||
    state.settings.boardSize !== prevBoardSize;
  if (boardChanged) {
    state.board = generateBoard(state.settings.boardSeed, {
      balanced: state.settings.balancedBoard,
      size: state.settings.boardSize,
    });
    state.robberHexId = pickRandomDesertHex(state.board);
    state.bank = fullBankCounts(state.settings.boardSize);
  }
  state.stateVersion++;
  return boardChanged;
}

export function rerollLobbyBoard(state: GameState, customSeed?: string): void {
  const newSeed = customSeed?.trim() || crypto.randomBytes(4).toString('hex');
  if (
    state.settings.boardSize === 'standard' &&
    Object.keys(state.players).length > STANDARD_BOARD_MAX_PLAYERS
  ) {
    state.settings.boardSize = 'large';
  }
  const boardSize: BoardSize = state.settings.boardSize ?? 'large';
  state.settings.balancedBoard = true;
  state.settings.boardSeed = newSeed;
  state.board = generateBoard(newSeed, { balanced: true, size: boardSize });
  state.robberHexId = pickRandomDesertHex(state.board);
  state.bank = fullBankCounts(boardSize);
  state.stateVersion++;
}

export function buildResetLobbyState(
  prevState: GameState,
  prevTokens: Record<string, string>,
): { nextState: GameState; nextTokens: Record<string, string> } {
  const connectedPlayers = Object.values(prevState.players)
    .filter((p) => p.connected)
    .sort((a, b) => a.seatIndex - b.seatIndex);

  const boardSize: BoardSize =
    connectedPlayers.length > STANDARD_BOARD_MAX_PLAYERS
      ? 'large'
      : (prevState.settings.boardSize ?? 'large');

  const newSeed = crypto.randomBytes(4).toString('hex');
  const nextLobby = createLobbyState({
    ...prevState.settings,
    boardSize,
    boardSeed: newSeed,
  });
  nextLobby.stateVersion = prevState.stateVersion + 1;

  const nextTokens: Record<string, string> = {};
  connectedPlayers.forEach((p, idx) => {
    const isBot = Boolean(p.isBot);
    const fresh = createPlayerState(
      p.id,
      idx,
      p.name,
      p.color,
      !isBot && p.isHost,
      isBot,
      isBot ? (p.botKind ?? 'smart') : undefined,
    );
    fresh.connected = true;
    fresh.autoCollect = p.autoCollect;
    nextLobby.players[p.id] = fresh;
    if (!isBot && prevTokens[p.id]) {
      nextTokens[p.id] = prevTokens[p.id];
    }
  });

  if (!Object.values(nextLobby.players).some((p) => p.isHost && !p.isBot)) {
    const firstHuman = Object.values(nextLobby.players).find((p) => !p.isBot);
    if (firstHuman) firstHuman.isHost = true;
  }

  nextLobby.robberHexId = pickRandomDesertHex(nextLobby.board);
  return { nextState: nextLobby, nextTokens };
}

export function kickDisconnectedSeat(
  state: GameState,
  tokensByPlayerId: Record<string, string>,
  seatId: string,
): 'removed' | 'rotated' | 'noop' {
  const target = state.players[seatId];
  if (!target || target.connected || target.isBot) return 'noop';

  if (state.phase === 'lobby') {
    delete state.players[seatId];
    delete tokensByPlayerId[seatId];
    if (target.isHost) {
      const nextHost = Object.values(state.players)
        .filter((p) => !p.isBot)
        .sort((a, b) => a.seatIndex - b.seatIndex)[0];
      if (nextHost) nextHost.isHost = true;
    }
    state.stateVersion++;
    return 'removed';
  }

  // Mid-game: rotate token so seat becomes immediately claimable by anyone with room code + name
  tokensByPlayerId[seatId] = crypto.randomUUID();
  return 'rotated';
}
