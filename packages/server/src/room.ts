import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  applyAction,
  canAffordAnySbpAction,
  ClientMessageSchema,
  createDefaultSettings,
  createLobbyState,
  generateBoard,
  getActivePlayerId,
  MAX_PLAYERS,
  redactEvent,
  redactPatch,
  redactState,
  STANDARD_BOARD_MAX_PLAYERS,
  startGameState,
  sumResources,
  type ChatItem,
  type ClientMessage,
  type GameAction,
  type GameEvent,
  type GameState,
  type ServerMessage,
} from '@catan/shared';
import { type ServerConfig } from './config.js';
import { GeminiDecisionProvider } from './llm/geminiClient.js';
import { LlmLogStore, type LlmLogsSnapshot } from './llm/llmLogs.js';
import type { LlmDecisionProvider } from './llm/types.js';
import type { PersistedRoomSnapshot, RoomPersistence } from './persist.js';
import { autoDiscardPlayer, autoResolveTurn } from './room/autoResolve.js';
import {
  AuthRateLimiter,
  formatRetryAfter,
  secretsEqual,
} from './room/authRateLimiter.js';
import {
  applyLobbySettings,
  buildResetLobbyState,
  createNewBotSeat,
  createNewSeat,
  enforceBoardSizeForPlayerCount,
  getDisconnectedSeatsSummary,
  kickDisconnectedSeat,
  removeBotSeat,
  rerollLobbyBoard,
} from './room/lobbyHandlers.js';
import { BotController } from './room/botController.js';
import { makeCryptoRng } from './room/rng.js';
import { RoomTimers, type SyncPhaseTimersOptions } from './room/timers.js';
import type { ClientConn } from './room/types.js';

export class GameRoom {
  private state: GameState;
  private tokensByPlayerId: Record<string, string> = {};
  private chatHistory: ChatItem[] = [];
  private readonly clients = new Set<ClientConn>();
  private readonly socketsByPlayerId = new Map<string, ClientConn>();
  private readonly timers = new RoomTimers();
  private readonly llmLogs = new LlmLogStore(120);
  private readonly llmProvider: LlmDecisionProvider;
  private readonly botController: BotController;
  private readonly authLimiter: AuthRateLimiter;

  constructor(
    private readonly config: ServerConfig,
    private readonly persistence: RoomPersistence,
    restored?: PersistedRoomSnapshot | null,
    llmProvider?: LlmDecisionProvider,
  ) {
    this.authLimiter = new AuthRateLimiter(config);
    this.llmProvider =
      llmProvider ??
      new GeminiDecisionProvider({
        apiKeys: config.geminiApiKeys,
        modelsByTier: {
          deep: config.geminiModelsDeep,
          tactical: config.geminiModelsTactical,
          quick: config.geminiModelsQuick,
        },
        rpmLimit: config.geminiRpmLimit,
        minGapMs: config.geminiMinGapMs,
        timeoutMs: config.geminiTimeoutMs,
        deepTimeoutMs: config.geminiDeepTimeoutMs,
        includeThoughts: config.devMode,
      });
    this.botController = new BotController(this.llmProvider, config.devMode ? this.llmLogs : null);
    if (restored) {
      this.state = restored.state;
      this.state.settings.sbpAllowMaritime = true;
      this.state.settings.sbpAllowPlayDevCards = true;
      this.state.settings.balancedBoard = true;
      this.state.settings.boardSize = this.state.settings.boardSize ?? 'large';
      this.state.settings.showBankStats = Boolean(this.state.settings.showBankStats);
      this.state.board.size =
        this.state.board.size ?? (this.state.board.hexOrder.length <= 19 ? 'standard' : 'large');
      this.state.settings.minPlayers = config.debugMinPlayers;
      if (this.state.phase === 'lobby') {
        enforceBoardSizeForPlayerCount(this.state);
      }
      this.tokensByPlayerId = restored.tokensByPlayerId ?? {};
      this.chatHistory = restored.chatHistory ?? [];
      // Mark human seats disconnected on fresh boot until clients reconnect; bots stay online
      for (const p of Object.values(this.state.players)) {
        if (p.isBot) {
          p.connected = true;
          p.disconnectedAt = null;
          p.ready = true;
          p.isHost = false;
        } else {
          p.isBot = false;
          p.connected = false;
          p.disconnectedAt = p.disconnectedAt ?? Date.now();
        }
      }
    } else {
      const initialSeed = crypto.randomBytes(4).toString('hex');
      this.state = createLobbyState(createDefaultSettings(initialSeed, config.debugMinPlayers));
    }
    this.syncPhaseTimers({ forceReset: true });
    this.botController.syncSnapshot(this.state);
    this.scheduleBotTick();
  }

  getStateSnapshot(): GameState {
    return this.state;
  }

  getLlmLogsSnapshot(): LlmLogsSnapshot {
    const diag = this.llmProvider.getDiagnostics ? this.llmProvider.getDiagnostics() : null;
    return this.llmLogs.getSnapshot(diag);
  }

  private createSnapshotPayload(): PersistedRoomSnapshot {
    return {
      version: 1,
      savedAt: Date.now(),
      state: this.state,
      tokensByPlayerId: this.tokensByPlayerId,
      chatHistory: this.chatHistory.slice(-100),
    };
  }

  private schedulePersist(): void {
    this.persistence.scheduleSave(() => this.createSnapshotPayload());
  }

  async flushPersist(): Promise<void> {
    await this.persistence.flushNow(this.createSnapshotPayload());
  }

  attachSocket(ws: WebSocket, ip = 'unknown'): void {
    const now = Date.now();
    const conn: ClientConn = {
      ws,
      playerId: null,
      isSpectator: false,
      lastSeen: now,
      ip,
      connectedAt: now,
    };
    this.clients.add(conn);

    ws.on('message', (raw) => {
      conn.lastSeen = Date.now();
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const res = ClientMessageSchema.safeParse(parsedJson);
      if (!res.success) {
        if (typeof (parsedJson as { clientSeq?: unknown })?.clientSeq === 'number') {
          this.send(ws, {
            type: 'actionRejected',
            clientSeq: (parsedJson as { clientSeq: number }).clientSeq,
            reason: 'Malformed message payload.',
          });
        }
        return;
      }
      this.handleMessage(conn, res.data);
    });

    ws.on('close', () => {
      this.handleDisconnect(conn);
    });

    ws.on('error', () => {
      this.handleDisconnect(conn);
    });
  }

  sweepHeartbeats(now = Date.now()): void {
    this.authLimiter.sweep(now);
    for (const conn of this.clients) {
      const timedOutIdle = now - conn.lastSeen > this.config.heartbeatDropMs;
      const timedOutUnauth =
        !conn.playerId && !conn.isSpectator && now - conn.connectedAt > this.config.unauthTimeoutMs;
      if (timedOutIdle || timedOutUnauth) {
        try {
          conn.ws.terminate();
        } catch {
          // ignore
        }
        this.handleDisconnect(conn);
      }
    }
  }

  dispose(): void {
    this.timers.dispose();
    this.botController.dispose();
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastAll(builder: (playerId: string | null) => ServerMessage): void {
    for (const conn of this.clients) {
      // Spectators receive the same redacted stream with a null viewer id.
      if (conn.playerId || conn.isSpectator) {
        this.send(conn.ws, builder(conn.playerId));
      }
    }
  }

  private spectatorCount(): number {
    let count = 0;
    for (const conn of this.clients) {
      if (conn.isSpectator) count++;
    }
    return count;
  }

  private sendWelcome(conn: ClientConn, playerId: string | null): void {
    const token = playerId ? this.tokensByPlayerId[playerId] ?? null : null;
    this.send(conn.ws, {
      type: 'welcome',
      role: playerId ? 'player' : 'spectator',
      playerId,
      playerToken: token,
      state: redactState(this.state, playerId),
      chatHistory: this.chatHistory.slice(-50),
      spectatorCount: this.spectatorCount(),
      llmBotsAvailable: this.llmProvider.isAvailable() && this.config.geminiMaxBots > 0,
      maxLlmBots: this.config.geminiMaxBots,
    });
  }

  private broadcastPresence(): void {
    const spectatorCount = this.spectatorCount();
    this.broadcastAll((viewerId) => ({
      type: 'presence',
      players: redactState(this.state, viewerId).players,
      stateVersion: this.state.stateVersion,
      spectatorCount,
    }));
  }

  private broadcastEvents(
    events: GameEvent[],
    clientSeqAck?: { playerId: string; clientSeq: number },
  ): void {
    this.syncPhaseTimers({ events });
    const { turnDeadline, sbpDeadline } = this.timers.getDeadlines();
    this.broadcastAll((viewerId) => ({
      type: 'events',
      stateVersion: this.state.stateVersion,
      events: events.map((ev) => redactEvent(ev, viewerId)),
      patch: redactPatch(this.state, viewerId),
      turnDeadline,
      sbpDeadline,
      ...(clientSeqAck ? { clientSeqAck } : {}),
    }));
    this.schedulePersist();
    this.botController.observeEvents(this.state, events);
    this.scheduleBotTick();
  }

  private broadcastSnapshot(): void {
    this.syncPhaseTimers({ forceReset: true });
    const { turnDeadline, sbpDeadline } = this.timers.getDeadlines();
    this.broadcastAll((viewerId) => ({
      type: 'snapshot',
      state: redactState(this.state, viewerId),
      turnDeadline,
      sbpDeadline,
    }));
    this.schedulePersist();
    this.botController.syncSnapshot(this.state);
    this.scheduleBotTick();
  }

  private handleMessage(conn: ClientConn, msg: ClientMessage): void {
    if (msg.type === 'ping') {
      this.send(conn.ws, { type: 'pong', t: msg.t, serverTime: Date.now() });
      return;
    }

    if (msg.type === 'hello') {
      this.handleHello(conn, msg);
      return;
    }

    if (msg.type === 'claimSeat') {
      this.handleClaimSeat(conn, msg);
      return;
    }

    // Spectators are read-only: they may resync their snapshot but never act.
    if (!conn.playerId) {
      if (conn.isSpectator && msg.type === 'requestSnapshot') {
        const { turnDeadline, sbpDeadline } = this.timers.getDeadlines();
        this.send(conn.ws, {
          type: 'snapshot',
          state: redactState(this.state, null),
          turnDeadline,
          sbpDeadline,
        });
      }
      return;
    }

    // All remaining messages require authenticated seat
    const playerId = conn.playerId;
    if (!this.state.players[playerId]) {
      return;
    }

    const player = this.state.players[playerId];

    switch (msg.type) {
      case 'requestSnapshot': {
        const { turnDeadline, sbpDeadline } = this.timers.getDeadlines();
        this.send(conn.ws, {
          type: 'snapshot',
          state: redactState(this.state, playerId),
          turnDeadline,
          sbpDeadline,
        });
        return;
      }

      case 'setName': {
        player.name = msg.name;
        this.state.stateVersion++;
        this.broadcastPresence();
        this.schedulePersist();
        return;
      }

      case 'setColor': {
        if (this.state.phase !== 'lobby') return;
        const targetId = msg.seatId ?? playerId;
        const targetPlayer = this.state.players[targetId];
        if (!targetPlayer) return;
        if (targetId !== playerId && !(player.isHost && targetPlayer.isBot)) return;
        const taken = Object.values(this.state.players).some(
          (p) => p.id !== targetId && p.color === msg.color,
        );
        if (taken) return;
        targetPlayer.color = msg.color;
        this.state.stateVersion++;
        this.broadcastPresence();
        this.schedulePersist();
        return;
      }

      case 'addBot': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        if (Object.keys(this.state.players).length >= MAX_PLAYERS) return;
        const requestedKind = msg.botKind ?? 'smart';
        if (requestedKind === 'llm') {
          if (!this.llmProvider.isAvailable()) return;
          const currentLlmBots = Object.values(this.state.players).filter(
            (p) => p.isBot && p.botKind === 'llm',
          ).length;
          if (currentLlmBots >= this.config.geminiMaxBots) return;
        }
        createNewBotSeat(this.state, msg.name, requestedKind);
        const boardUpgraded = enforceBoardSizeForPlayerCount(this.state);
        if (boardUpgraded) {
          this.broadcastSnapshot();
        } else {
          this.broadcastPresence();
          this.schedulePersist();
        }
        return;
      }

      case 'removeBot': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        if (removeBotSeat(this.state, msg.seatId)) {
          this.broadcastPresence();
          this.schedulePersist();
        }
        return;
      }

      case 'ready': {
        if (this.state.phase !== 'lobby') return;
        player.ready = msg.ready;
        this.state.stateVersion++;
        this.broadcastPresence();
        this.schedulePersist();
        return;
      }

      case 'lobbySettings': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        applyLobbySettings(this.state, msg.settings);
        this.broadcastSnapshot();
        return;
      }

      case 'rerollBoard': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        rerollLobbyBoard(this.state, msg.seed);
        this.broadcastSnapshot();
        return;
      }

      case 'startGame': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        const allPlayers = Object.values(this.state.players);
        if (allPlayers.length < this.state.settings.minPlayers) return;
        if (!allPlayers.every((p) => p.ready || p.isHost)) return;
        this.state.settings.sbpAllowMaritime = true;
        this.state.settings.sbpAllowPlayDevCards = true;
        enforceBoardSizeForPlayerCount(this.state);
        this.launchNewGame();
        return;
      }

      case 'rematch': {
        if (this.state.phase !== 'gameover') return;
        const newSeed = crypto.randomBytes(4).toString('hex');
        const boardSize =
          Object.keys(this.state.players).length > STANDARD_BOARD_MAX_PLAYERS
            ? 'large'
            : (this.state.settings.boardSize ?? 'large');
        this.state.settings.balancedBoard = true;
        this.state.settings.boardSize = boardSize;
        this.state.settings.boardSeed = newSeed;
        this.state.board = generateBoard(newSeed, { balanced: true, size: boardSize });
        this.launchNewGame();
        return;
      }

      case 'resetToLobby': {
        if (this.state.phase === 'lobby' || !player.isHost) return;
        const { nextState, nextTokens } = buildResetLobbyState(
          this.state,
          this.tokensByPlayerId,
        );
        this.tokensByPlayerId = nextTokens;
        this.state = nextState;
        this.timers.clearAllDiscardTimers();
        this.botController.reset();
        this.broadcastSnapshot();
        void this.flushPersist();
        return;
      }

      case 'kickSeat': {
        const outcome = kickDisconnectedSeat(this.state, this.tokensByPlayerId, msg.seatId);
        if (outcome === 'removed') {
          this.broadcastPresence();
          this.schedulePersist();
        } else if (outcome === 'rotated') {
          this.schedulePersist();
        }
        return;
      }

      case 'setAutoCollect': {
        player.autoCollect = msg.autoCollect;
        this.state.stateVersion++;
        if (msg.autoCollect && this.state.phase !== 'lobby' && this.state.phase !== 'gameover') {
          const totalPending = sumResources(player.pendingClaims);
          if (totalPending > 0) {
            const res = applyAction(this.state, playerId, { type: 'claimAll' });
            if ('state' in res) {
              this.state = res.state;
              this.broadcastEvents(res.events);
              return;
            }
          }
        }
        this.broadcastEvents([]);
        return;
      }

      case 'skipTurn': {
        this.handleSkipDisconnectedTurn();
        return;
      }

      case 'action': {
        this.handleGameAction(conn, playerId, msg.clientSeq, msg.action);
        return;
      }

      case 'chat': {
        const item: ChatItem = {
          id: crypto.randomUUID().slice(0, 8),
          playerId,
          name: player.name,
          color: player.color,
          text: msg.text,
          ts: Date.now(),
        };
        this.chatHistory.push(item);
        if (this.chatHistory.length > 100) this.chatHistory.shift();
        this.broadcastAll(() => ({ type: 'chat', message: item }));
        this.schedulePersist();
        return;
      }

      case 'emoji': {
        this.broadcastAll(() => ({
          type: 'emoji',
          playerId,
          emoji: msg.emoji,
          ts: Date.now(),
        }));
        return;
      }
    }
  }

  private verifyRoomCodeOrReject(conn: ClientConn, roomCode: string): boolean {
    const gate = this.authLimiter.checkAllowed(conn.ip);
    if (!gate.allowed) {
      this.send(conn.ws, {
        type: 'authError',
        reason: `Too many failed attempts. Try again in ${formatRetryAfter(gate.retryAfterSec)}.`,
      });
      try {
        conn.ws.close(4008, 'Rate limited');
      } catch {
        // ignore
      }
      return false;
    }

    if (!secretsEqual(roomCode, this.config.roomCode)) {
      const fail = this.authLimiter.recordFailure(conn.ip);
      this.send(conn.ws, {
        type: 'authError',
        reason: fail.locked
          ? `Too many failed attempts. Try again in ${formatRetryAfter(fail.retryAfterSec)}.`
          : 'Invalid room code.',
      });
      try {
        conn.ws.close(4003, 'Invalid room code');
      } catch {
        // ignore
      }
      return false;
    }

    this.authLimiter.recordSuccess(conn.ip);
    return true;
  }

  private handleHello(
    conn: ClientConn,
    msg: Extract<ClientMessage, { type: 'hello' }>,
  ): void {
    if (!this.verifyRoomCodeOrReject(conn, msg.roomCode)) {
      return;
    }

    if (msg.spectate) {
      if (!conn.playerId && !conn.isSpectator) {
        this.bindConnectionAsSpectator(conn);
      }
      return;
    }

    if (msg.playerToken) {
      const token = msg.playerToken;
      const existingId = Object.keys(this.tokensByPlayerId).find(
        (pId) =>
          this.state.players[pId] &&
          secretsEqual(this.tokensByPlayerId[pId], token),
      );
      if (existingId) {
        this.bindConnectionToSeat(conn, existingId);
        return;
      }
    }

    if (this.state.phase !== 'lobby') {
      this.send(conn.ws, {
        type: 'authError',
        reason: 'Game already in progress. Claim your disconnected seat below if you lost your token.',
        disconnectedSeats: getDisconnectedSeatsSummary(this.state),
      });
      return;
    }

    const seats = Object.values(this.state.players);
    if (seats.length >= MAX_PLAYERS) {
      this.send(conn.ws, {
        type: 'authError',
        reason: `Room is full (max ${MAX_PLAYERS} players). Claim a disconnected seat if yours is open.`,
        disconnectedSeats: getDisconnectedSeatsSummary(this.state),
      });
      return;
    }

    const playerId = createNewSeat(this.state, this.tokensByPlayerId, msg.name);
    const boardUpgraded = enforceBoardSizeForPlayerCount(this.state);
    this.bindConnectionToSeat(conn, playerId, boardUpgraded);
    this.schedulePersist();
  }

  private handleClaimSeat(
    conn: ClientConn,
    msg: Extract<ClientMessage, { type: 'claimSeat' }>,
  ): void {
    if (!this.verifyRoomCodeOrReject(conn, msg.roomCode)) {
      return;
    }
    const target = this.state.players[msg.seatId];
    if (!target || target.isBot) {
      this.send(conn.ws, {
        type: 'authError',
        reason: 'Seat no longer exists.',
        disconnectedSeats: getDisconnectedSeatsSummary(this.state),
      });
      return;
    }
    if (target.connected) {
      this.send(conn.ws, {
        type: 'authError',
        reason: 'That seat is currently connected.',
        disconnectedSeats: getDisconnectedSeatsSummary(this.state),
      });
      return;
    }
    if (target.name.trim().toLowerCase() !== msg.seatName.trim().toLowerCase()) {
      this.send(conn.ws, {
        type: 'authError',
        reason: 'Name does not match that seat.',
        disconnectedSeats: getDisconnectedSeatsSummary(this.state),
      });
      return;
    }
    // Rotate token for the reclaiming device
    this.tokensByPlayerId[target.id] = crypto.randomUUID();
    this.bindConnectionToSeat(conn, target.id);
    this.schedulePersist();
  }

  private bindConnectionAsSpectator(conn: ClientConn): void {
    conn.playerId = null;
    conn.isSpectator = true;
    this.sendWelcome(conn, null);
    this.broadcastPresence();
  }

  private bindConnectionToSeat(
    conn: ClientConn,
    playerId: string,
    broadcastFullSnapshot = false,
  ): void {
    const prevConn = this.socketsByPlayerId.get(playerId);
    if (prevConn && prevConn !== conn) {
      prevConn.playerId = null;
      try {
        prevConn.ws.close(4001, 'Replaced by new connection');
      } catch {
        // ignore
      }
    }

    conn.isSpectator = false;
    conn.playerId = playerId;
    this.socketsByPlayerId.set(playerId, conn);

    const p = this.state.players[playerId];
    p.connected = true;
    p.disconnectedAt = null;
    this.timers.clearDiscardTimer(playerId);

    this.sendWelcome(conn, playerId);
    if (broadcastFullSnapshot) {
      this.broadcastSnapshot();
    } else {
      this.broadcastPresence();
    }
  }

  private handleDisconnect(conn: ClientConn): void {
    this.clients.delete(conn);
    const playerId = conn.playerId;
    if (!playerId) {
      if (conn.isSpectator) {
        conn.isSpectator = false;
        this.broadcastPresence();
      }
      return;
    }
    if (this.socketsByPlayerId.get(playerId) !== conn) return;

    this.socketsByPlayerId.delete(playerId);
    const player = this.state.players[playerId];
    if (!player) return;

    player.connected = false;
    player.disconnectedAt = Date.now();

    const events: GameEvent[] = [];

    if (this.state.phase !== 'lobby' && this.state.phase !== 'gameover') {
      // Cancel pending trade offers involving disconnected player
      const kept = [];
      for (const offer of this.state.tradeOffers) {
        if (offer.fromPlayerId === playerId) {
          events.push({ type: 'tradeCancelled', offerId: offer.id });
        } else {
          kept.push(offer);
        }
      }
      if (kept.length !== this.state.tradeOffers.length) {
        this.state.tradeOffers = kept;
      }

      // Auto-claim pending claims for disconnected player
      if (sumResources(player.pendingClaims) > 0) {
        const res = applyAction(this.state, playerId, { type: 'claimAll' });
        if ('state' in res) {
          this.state = res.state;
          events.push(...res.events);
        }
      }

      // Schedule auto-discard after delay if they must discard
      if (this.state.phase === 'discard' && this.state.discardRequired[playerId]) {
        this.scheduleAutoDiscard(playerId);
      }
    }

    if (events.length > 0) {
      this.state.stateVersion++;
      this.broadcastEvents(events);
    } else {
      this.state.stateVersion++;
      this.broadcastPresence();
      this.schedulePersist();
      this.scheduleBotTick();
    }
  }

  private scheduleAutoDiscard(playerId: string): void {
    this.timers.scheduleAutoDiscard(playerId, this.config.autoDiscardMs, () => {
      const p = this.state.players[playerId];
      if (!p || p.connected) return;
      if (this.state.phase !== 'discard' || !this.state.discardRequired[playerId]) return;
      const res = autoDiscardPlayer(this.state, playerId);
      if (res) {
        this.state = res.state;
        this.broadcastEvents(res.events);
      }
    });
  }

  private handleSkipDisconnectedTurn(): void {
    if (this.state.phase === 'lobby' || this.state.phase === 'gameover') return;
    const activeId = getActivePlayerId(this.state);
    if (!activeId) return;
    const activePlayer = this.state.players[activeId];
    if (!activePlayer || activePlayer.connected || !activePlayer.disconnectedAt) return;
    if (Date.now() - activePlayer.disconnectedAt < this.config.skipDisconnectMs) return;

    const res = autoResolveTurn(this.state, activeId);
    if (res.events.length > 0) {
      this.state = res.state;
      this.broadcastEvents(res.events);
    }
  }

  private launchNewGame(): void {
    const ids = Object.values(this.state.players)
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => p.id);
    const deckSeed = crypto.randomBytes(8).toString('hex');
    const deserts = this.state.board.hexOrder.filter(
      (id) => this.state.board.hexes[id].terrain === 'desert',
    );
    const robberPick = deserts.length > 0 ? crypto.randomInt(deserts.length) : 0;

    const started = startGameState(this.state, ids, deckSeed, robberPick, ids.length > 1);
    this.state = started.state;
    this.botController.reset();
    this.broadcastSnapshot();
  }

  private broadcastBotStatus(botId: string, thinking: boolean, banter?: string): void {
    this.broadcastAll(() => ({
      type: 'botStatus',
      botId,
      thinking,
      ...(banter ? { banter } : {}),
    }));
  }

  private scheduleBotTick(): void {
    this.botController.schedule(this.config, {
      getState: () => this.state,
      executeBotAction: (botId, action) => this.executeServerBotAction(botId, action),
      fallbackResolveBot: (botId) => this.fallbackResolveBot(botId),
      onBotStatus: (botId, thinking, banter) => this.broadcastBotStatus(botId, thinking, banter),
    });
  }

  private executeServerBotAction(botId: string, action: GameAction): boolean {
    const res = applyAction(this.state, botId, action, makeCryptoRng());
    if ('error' in res) {
      return false;
    }
    this.state = res.state;
    if (this.state.phase === 'discard') {
      for (const reqId of Object.keys(this.state.discardRequired)) {
        const p = this.state.players[reqId];
        if (p && !p.connected && !p.isBot) {
          this.scheduleAutoDiscard(reqId);
        }
      }
    }
    this.broadcastEvents(res.events);
    return true;
  }

  private fallbackResolveBot(botId: string): void {
    if (this.state.phase === 'discard' && this.state.discardRequired[botId]) {
      const res = autoDiscardPlayer(this.state, botId);
      if (res) {
        this.state = res.state;
        this.broadcastEvents(res.events);
      }
      return;
    }
    if (getActivePlayerId(this.state) === botId) {
      const res = autoResolveTurn(this.state, botId);
      if (res.events.length > 0) {
        this.state = res.state;
        this.broadcastEvents(res.events);
      }
    }
  }

  private handleGameAction(
    conn: ClientConn,
    playerId: string,
    clientSeq: number,
    action: GameAction,
  ): void {
    const res = applyAction(this.state, playerId, action, makeCryptoRng());
    if ('error' in res) {
      this.send(conn.ws, {
        type: 'actionRejected',
        clientSeq,
        reason: res.error,
      });
      return;
    }

    this.state = res.state;

    // If entering discard phase, schedule auto-discard for any currently disconnected required players
    if (this.state.phase === 'discard') {
      for (const reqId of Object.keys(this.state.discardRequired)) {
        const p = this.state.players[reqId];
        if (p && !p.connected && !p.isBot) {
          this.scheduleAutoDiscard(reqId);
        }
      }
    }

    this.broadcastEvents(res.events, { playerId, clientSeq });
  }

  private syncPhaseTimers(options?: SyncPhaseTimersOptions): void {
    this.timers.syncPhaseTimers(
      this.state,
      this.config,
      {
        onSbpTimeout: () => {
          if (this.state.phase !== 'sbp') return;
          const cur = getActivePlayerId(this.state);
          if (!cur) return;
          const r = applyAction(this.state, cur, { type: 'passSbp' });
          if ('state' in r) {
            this.state = r.state;
            this.broadcastEvents(r.events);
          }
        },
        onSbpAutoSkip: (sbpId) => {
          if (this.state.phase !== 'sbp' || getActivePlayerId(this.state) !== sbpId) return;
          const latestP = this.state.players[sbpId];
          if (!latestP) return;
          if (
            latestP.connected &&
            (sumResources(latestP.pendingClaims) > 0 || canAffordAnySbpAction(this.state, sbpId))
          ) {
            return;
          }
          const r = applyAction(this.state, sbpId, { type: 'passSbp' });
          if ('state' in r) {
            this.state = r.state;
            this.broadcastEvents(r.events);
          }
        },
        onTurnTimeout: () => {
          const cur = getActivePlayerId(this.state);
          if (!cur) return;
          const res = autoResolveTurn(this.state, cur);
          if (res.events.length > 0) {
            this.state = res.state;
            this.broadcastEvents(res.events);
          }
        },
      },
      options,
    );
  }
}
