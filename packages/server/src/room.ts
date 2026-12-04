import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  applyAction,
  canAffordAnySbpAction,
  ClientMessageSchema,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  generateBoard,
  getActivePlayerId,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  MAX_PLAYERS,
  PLAYER_COLORS,
  redactEvent,
  redactPatch,
  redactState,
  RESOURCES,
  startGameState,
  sumResources,
  type ChatItem,
  type ClientMessage,
  type GameAction,
  type GameEvent,
  type GameState,
  type PlayerColor,
  type ResourceCounts,
  type ServerMessage,
} from '@catan/shared';
import { buildIceServers, type ServerConfig } from './config.js';
import type { PersistedRoomSnapshot, RoomPersistence } from './persist.js';
import { VoiceSignaling } from './signaling.js';

interface ClientConn {
  ws: WebSocket;
  playerId: string | null;
  lastSeen: number;
}

export class GameRoom {
  private state: GameState;
  private tokensByPlayerId: Record<string, string> = {};
  private chatHistory: ChatItem[] = [];
  private readonly clients = new Set<ClientConn>();
  private readonly socketsByPlayerId = new Map<string, ClientConn>();
  private readonly signaling = new VoiceSignaling();

  private turnTimer: NodeJS.Timeout | null = null;
  private turnDeadline: number | null = null;
  private sbpTimer: NodeJS.Timeout | null = null;
  private sbpAutoSkipTimer: NodeJS.Timeout | null = null;
  private sbpDeadline: number | null = null;
  private readonly discardTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly config: ServerConfig,
    private readonly persistence: RoomPersistence,
    restored?: PersistedRoomSnapshot | null,
  ) {
    if (restored) {
      this.state = restored.state;
      this.state.settings.sbpAllowMaritime = true;
      this.state.settings.sbpAllowPlayDevCards = true;
      this.state.settings.balancedBoard = true;
      this.tokensByPlayerId = restored.tokensByPlayerId ?? {};
      this.chatHistory = restored.chatHistory ?? [];
      // Mark all seats disconnected on fresh boot until clients reconnect
      for (const p of Object.values(this.state.players)) {
        p.connected = false;
        p.disconnectedAt = p.disconnectedAt ?? Date.now();
      }
    } else {
      const initialSeed = crypto.randomBytes(4).toString('hex');
      this.state = createLobbyState(createDefaultSettings(initialSeed, config.debugMinPlayers));
    }
    this.syncPhaseTimers();
  }

  getStateSnapshot(): GameState {
    return this.state;
  }

  private schedulePersist(): void {
    this.persistence.scheduleSave(() => ({
      version: 1,
      savedAt: Date.now(),
      state: this.state,
      tokensByPlayerId: this.tokensByPlayerId,
      chatHistory: this.chatHistory.slice(-100),
    }));
  }

  async flushPersist(): Promise<void> {
    await this.persistence.flushNow({
      version: 1,
      savedAt: Date.now(),
      state: this.state,
      tokensByPlayerId: this.tokensByPlayerId,
      chatHistory: this.chatHistory.slice(-100),
    });
  }

  attachSocket(ws: WebSocket): void {
    const conn: ClientConn = { ws, playerId: null, lastSeen: Date.now() };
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
    for (const conn of this.clients) {
      if (now - conn.lastSeen > this.config.heartbeatDropMs) {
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
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.sbpTimer) clearTimeout(this.sbpTimer);
    if (this.sbpAutoSkipTimer) clearTimeout(this.sbpAutoSkipTimer);
    for (const t of this.discardTimers.values()) clearTimeout(t);
    this.discardTimers.clear();
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcastAll(builder: (playerId: string | null) => ServerMessage): void {
    for (const conn of this.clients) {
      if (conn.playerId) {
        this.send(conn.ws, builder(conn.playerId));
      }
    }
  }

  private sendWelcome(conn: ClientConn, playerId: string): void {
    const token = this.tokensByPlayerId[playerId];
    this.send(conn.ws, {
      type: 'welcome',
      playerId,
      playerToken: token,
      iceServers: buildIceServers(this.config),
      state: redactState(this.state, playerId),
      voicePeers: this.signaling.listPeers(),
      chatHistory: this.chatHistory.slice(-50),
    });
  }

  private broadcastPresence(): void {
    this.broadcastAll((viewerId) => ({
      type: 'presence',
      players: redactState(this.state, viewerId).players,
      stateVersion: this.state.stateVersion,
    }));
  }

  private broadcastEvents(
    events: GameEvent[],
    clientSeqAck?: { playerId: string; clientSeq: number },
  ): void {
    this.syncPhaseTimers();
    this.broadcastAll((viewerId) => ({
      type: 'events',
      stateVersion: this.state.stateVersion,
      events: events.map((ev) => redactEvent(ev, viewerId)),
      patch: redactPatch(this.state, viewerId),
      turnDeadline: this.turnDeadline,
      sbpDeadline: this.sbpDeadline,
      ...(clientSeqAck ? { clientSeqAck } : {}),
    }));
    this.schedulePersist();
  }

  private broadcastSnapshot(): void {
    this.syncPhaseTimers();
    this.broadcastAll((viewerId) => ({
      type: 'snapshot',
      state: redactState(this.state, viewerId),
      voicePeers: this.signaling.listPeers(),
      turnDeadline: this.turnDeadline,
      sbpDeadline: this.sbpDeadline,
    }));
    this.schedulePersist();
  }

  private getDisconnectedSeatsSummary() {
    return Object.values(this.state.players)
      .filter((p) => !p.connected)
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => ({ id: p.id, name: p.name, color: p.color }));
  }

  private handleMessage(conn: ClientConn, msg: ClientMessage): void {
    if (msg.type === 'ping') {
      this.send(conn.ws, { type: 'pong', t: msg.t, serverTime: Date.now() });
      return;
    }

    if (msg.type === 'hello') {
      if (msg.roomCode !== this.config.roomCode) {
        this.send(conn.ws, { type: 'authError', reason: 'Invalid room code.' });
        return;
      }

      // Check existing token
      if (msg.playerToken) {
        const existingId = Object.keys(this.tokensByPlayerId).find(
          (pId) => this.tokensByPlayerId[pId] === msg.playerToken && this.state.players[pId],
        );
        if (existingId) {
          this.bindConnectionToSeat(conn, existingId);
          return;
        }
      }

      // New seat only allowed in lobby & < 6 players
      if (this.state.phase !== 'lobby') {
        this.send(conn.ws, {
          type: 'authError',
          reason: 'Game already in progress. Claim your disconnected seat below if you lost your token.',
          disconnectedSeats: this.getDisconnectedSeatsSummary(),
        });
        return;
      }

      const seats = Object.values(this.state.players);
      if (seats.length >= MAX_PLAYERS) {
        this.send(conn.ws, {
          type: 'authError',
          reason: `Room is full (max ${MAX_PLAYERS} players). Claim a disconnected seat if yours is open.`,
          disconnectedSeats: this.getDisconnectedSeatsSummary(),
        });
        return;
      }

      const usedSeats = new Set(seats.map((s) => s.seatIndex));
      let seatIndex = 0;
      while (usedSeats.has(seatIndex)) seatIndex++;

      const usedColors = new Set(seats.map((s) => s.color));
      const color: PlayerColor =
        PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[seatIndex % PLAYER_COLORS.length];

      const playerId = `p_${crypto.randomUUID().slice(0, 8)}`;
      const token = crypto.randomUUID();
      const isHost = seats.length === 0 || !seats.some((s) => s.isHost);
      const cleanName = (msg.name || '').trim().slice(0, 24) || `Player ${seatIndex + 1}`;

      this.state.players[playerId] = createPlayerState(playerId, seatIndex, cleanName, color, isHost);
      this.tokensByPlayerId[playerId] = token;
      this.state.stateVersion++;

      this.bindConnectionToSeat(conn, playerId, true);
      this.schedulePersist();
      return;
    }

    if (msg.type === 'claimSeat') {
      if (msg.roomCode !== this.config.roomCode) {
        this.send(conn.ws, { type: 'authError', reason: 'Invalid room code.' });
        return;
      }
      const target = this.state.players[msg.seatId];
      if (!target) {
        this.send(conn.ws, {
          type: 'authError',
          reason: 'Seat no longer exists.',
          disconnectedSeats: this.getDisconnectedSeatsSummary(),
        });
        return;
      }
      if (target.connected) {
        this.send(conn.ws, {
          type: 'authError',
          reason: 'That seat is currently connected.',
          disconnectedSeats: this.getDisconnectedSeatsSummary(),
        });
        return;
      }
      if (target.name.trim().toLowerCase() !== msg.seatName.trim().toLowerCase()) {
        this.send(conn.ws, {
          type: 'authError',
          reason: 'Name does not match that seat.',
          disconnectedSeats: this.getDisconnectedSeatsSummary(),
        });
        return;
      }
      // Rotate token for the reclaiming device
      this.tokensByPlayerId[target.id] = crypto.randomUUID();
      this.bindConnectionToSeat(conn, target.id);
      this.schedulePersist();
      return;
    }

    // All remaining messages require authenticated seat
    const playerId = conn.playerId;
    if (!playerId || !this.state.players[playerId]) {
      this.send(conn.ws, { type: 'authError', reason: 'Not authenticated.' });
      return;
    }

    const player = this.state.players[playerId];

    switch (msg.type) {
      case 'requestSnapshot': {
        this.send(conn.ws, {
          type: 'snapshot',
          state: redactState(this.state, playerId),
          voicePeers: this.signaling.listPeers(),
          turnDeadline: this.turnDeadline,
          sbpDeadline: this.sbpDeadline,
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
        const taken = Object.values(this.state.players).some(
          (p) => p.id !== playerId && p.color === msg.color,
        );
        if (taken) return;
        player.color = msg.color;
        this.state.stateVersion++;
        this.broadcastPresence();
        this.schedulePersist();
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
        const prevBalanced = this.state.settings.balancedBoard;
        const prevSeed = this.state.settings.boardSeed;
        this.state.settings = { ...this.state.settings, ...msg.settings };
        const boardChanged =
          this.state.settings.balancedBoard !== prevBalanced ||
          this.state.settings.boardSeed !== prevSeed;
        if (boardChanged) {
          this.state.board = generateBoard(this.state.settings.boardSeed, {
            balanced: this.state.settings.balancedBoard,
          });
          this.placeRobberOnDesert();
        }
        this.state.stateVersion++;
        this.broadcastSnapshot();
        return;
      }

      case 'rerollBoard': {
        if (this.state.phase !== 'lobby' || !player.isHost) return;
        const newSeed = msg.seed?.trim() || crypto.randomBytes(4).toString('hex');
        this.state.settings.balancedBoard = true;
        this.state.settings.boardSeed = newSeed;
        this.state.board = generateBoard(newSeed, {
          balanced: true,
        });
        this.placeRobberOnDesert();
        this.state.stateVersion++;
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
        this.launchNewGame();
        return;
      }

      case 'rematch': {
        if (this.state.phase !== 'gameover') return;
        const newSeed = crypto.randomBytes(4).toString('hex');
        this.state.settings.balancedBoard = true;
        this.state.settings.boardSeed = newSeed;
        this.state.board = generateBoard(newSeed, {
          balanced: true,
        });
        this.launchNewGame();
        return;
      }

      case 'resetToLobby': {
        if (this.state.phase === 'lobby' || !player.isHost) return;
        const prevVersion = this.state.stateVersion;
        const newSeed = crypto.randomBytes(4).toString('hex');
        const nextLobby = createLobbyState({
          ...this.state.settings,
          boardSeed: newSeed,
        });
        nextLobby.stateVersion = prevVersion + 1;

        const connectedPlayers = Object.values(this.state.players)
          .filter((p) => p.connected)
          .sort((a, b) => a.seatIndex - b.seatIndex);

        const nextTokens: Record<string, string> = {};
        connectedPlayers.forEach((p, idx) => {
          const fresh = createPlayerState(p.id, idx, p.name, p.color, p.isHost);
          fresh.connected = true;
          fresh.autoCollect = p.autoCollect;
          nextLobby.players[p.id] = fresh;
          if (this.tokensByPlayerId[p.id]) {
            nextTokens[p.id] = this.tokensByPlayerId[p.id];
          }
        });
        if (!Object.values(nextLobby.players).some((p) => p.isHost)) {
          const first = Object.values(nextLobby.players)[0];
          if (first) first.isHost = true;
        }

        this.tokensByPlayerId = nextTokens;
        this.state = nextLobby;
        this.placeRobberOnDesert();
        for (const t of this.discardTimers.values()) clearTimeout(t);
        this.discardTimers.clear();
        this.broadcastSnapshot();
        void this.flushPersist();
        return;
      }

      case 'kickSeat': {
        const target = this.state.players[msg.seatId];
        if (!target || target.connected) return;
        if (this.state.phase === 'lobby') {
          delete this.state.players[msg.seatId];
          delete this.tokensByPlayerId[msg.seatId];
          if (target.isHost) {
            const nextHost = Object.values(this.state.players).sort(
              (a, b) => a.seatIndex - b.seatIndex,
            )[0];
            if (nextHost) nextHost.isHost = true;
          }
          this.state.stateVersion++;
          this.broadcastPresence();
          this.schedulePersist();
        } else {
          // Mid-game: rotate token so seat becomes immediately claimable by anyone with room code + name
          this.tokensByPlayerId[msg.seatId] = crypto.randomUUID();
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

      case 'voiceState': {
        this.signaling.updateState(playerId, msg.joined, msg.muted, msg.deafened);
        const peersMsg = this.signaling.buildPeersMessage();
        this.broadcastAll(() => peersMsg);
        return;
      }

      case 'rtc': {
        const targetConn = this.socketsByPlayerId.get(msg.targetId);
        if (targetConn) {
          this.send(targetConn.ws, {
            type: 'rtc',
            fromId: playerId,
            payload: msg.payload,
          });
        }
        return;
      }
    }
  }

  private bindConnectionToSeat(conn: ClientConn, playerId: string, isNewSeat = false): void {
    // Close previous socket for this seat if any
    const prevConn = this.socketsByPlayerId.get(playerId);
    if (prevConn && prevConn !== conn) {
      prevConn.playerId = null;
      try {
        prevConn.ws.close(4001, 'Replaced by new connection');
      } catch {
        // ignore
      }
    }

    conn.playerId = playerId;
    this.socketsByPlayerId.set(playerId, conn);

    const p = this.state.players[playerId];
    p.connected = true;
    p.disconnectedAt = null;
    const dTimer = this.discardTimers.get(playerId);
    if (dTimer) {
      clearTimeout(dTimer);
      this.discardTimers.delete(playerId);
    }

    this.sendWelcome(conn, playerId);
    if (isNewSeat) {
      this.broadcastPresence();
    } else {
      this.broadcastPresence();
    }
  }

  private handleDisconnect(conn: ClientConn): void {
    this.clients.delete(conn);
    const playerId = conn.playerId;
    if (!playerId) return;
    if (this.socketsByPlayerId.get(playerId) !== conn) return;

    this.socketsByPlayerId.delete(playerId);
    const player = this.state.players[playerId];
    if (!player) return;

    player.connected = false;
    player.disconnectedAt = Date.now();

    if (this.signaling.removePeer(playerId)) {
      const peersMsg = this.signaling.buildPeersMessage();
      this.broadcastAll(() => peersMsg);
    }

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

      // Schedule auto-discard after 20s if they must discard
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
    }
  }

  private scheduleAutoDiscard(playerId: string): void {
    if (this.discardTimers.has(playerId)) return;
    const t = setTimeout(() => {
      this.discardTimers.delete(playerId);
      const p = this.state.players[playerId];
      if (!p || p.connected) return;
      if (this.state.phase !== 'discard' || !this.state.discardRequired[playerId]) return;
      this.autoDiscardForPlayer(playerId);
    }, this.config.autoDiscardMs);
    this.discardTimers.set(playerId, t);
  }

  private autoDiscardForPlayer(playerId: string): void {
    const req = this.state.discardRequired[playerId];
    const p = this.state.players[playerId];
    if (!req || !p) return;

    const pool: (keyof ResourceCounts)[] = [];
    for (const r of RESOURCES) {
      for (let i = 0; i < p.resources[r]; i++) pool.push(r);
    }
    const chosen: Partial<ResourceCounts> = {};
    for (let i = 0; i < req && pool.length > 0; i++) {
      const idx = crypto.randomInt(pool.length);
      const r = pool.splice(idx, 1)[0];
      chosen[r] = (chosen[r] ?? 0) + 1;
    }

    const res = applyAction(this.state, playerId, { type: 'discardCards', resources: chosen });
    if ('state' in res) {
      this.state = res.state;
      this.broadcastEvents(res.events);
    }
  }

  private handleSkipDisconnectedTurn(): void {
    if (this.state.phase === 'lobby' || this.state.phase === 'gameover') return;
    const activeId = getActivePlayerId(this.state);
    if (!activeId) return;
    const activePlayer = this.state.players[activeId];
    if (!activePlayer || activePlayer.connected || !activePlayer.disconnectedAt) return;
    if (Date.now() - activePlayer.disconnectedAt < this.config.skipDisconnectMs) return;

    this.autoResolveActiveTurn(activeId);
  }

  private autoResolveActiveTurn(activeId: string): void {
    const allEvents: GameEvent[] = [];

    if (this.state.phase === 'setup' && this.state.setup) {
      if (this.state.setup.step === 'settlement') {
        const verts = getLegalSettlementVertices(this.state, activeId, true);
        if (verts.length > 0) {
          const v = verts[crypto.randomInt(verts.length)];
          const r = applyAction(this.state, activeId, { type: 'placeSetupSettlement', vertexId: v });
          if ('state' in r) {
            this.state = r.state;
            allEvents.push(...r.events);
          }
        }
      }
      if (this.state.phase === 'setup' && this.state.setup?.step === 'road') {
        const edges = getLegalRoadEdges(
          this.state,
          activeId,
          this.state.setup.lastSettlementVertexId,
        );
        if (edges.length > 0) {
          const e = edges[crypto.randomInt(edges.length)];
          const r = applyAction(this.state, activeId, { type: 'placeSetupRoad', edgeId: e });
          if ('state' in r) {
            this.state = r.state;
            allEvents.push(...r.events);
          }
        }
      }
      if (allEvents.length > 0) this.broadcastEvents(allEvents);
      return;
    }

    // Resolve pending discards if any
    if (this.state.phase === 'discard') {
      for (const pId of Object.keys(this.state.discardRequired)) {
        const req = this.state.discardRequired[pId];
        const p = this.state.players[pId];
        if (!req || !p) continue;
        const pool: (keyof ResourceCounts)[] = [];
        for (const res of RESOURCES) {
          for (let i = 0; i < p.resources[res]; i++) pool.push(res);
        }
        const chosen: Partial<ResourceCounts> = {};
        for (let i = 0; i < req && pool.length > 0; i++) {
          const idx = crypto.randomInt(pool.length);
          const picked = pool.splice(idx, 1)[0];
          chosen[picked] = (chosen[picked] ?? 0) + 1;
        }
        const r = applyAction(this.state, pId, { type: 'discardCards', resources: chosen });
        if ('state' in r) {
          this.state = r.state;
          allEvents.push(...r.events);
        }
      }
    }

    if (this.state.phase === 'roll') {
      const r = applyAction(this.state, activeId, { type: 'rollDice' }, this.makeCryptoRng());
      if ('state' in r) {
        this.state = r.state;
        allEvents.push(...r.events);
      }
      if (this.state.phase === 'discard') {
        for (const pId of Object.keys(this.state.discardRequired)) {
          const req = this.state.discardRequired[pId];
          const p = this.state.players[pId];
          if (!req || !p) continue;
          const pool: (keyof ResourceCounts)[] = [];
          for (const res of RESOURCES) {
            for (let i = 0; i < p.resources[res]; i++) pool.push(res);
          }
          const chosen: Partial<ResourceCounts> = {};
          for (let i = 0; i < req && pool.length > 0; i++) {
            const idx = crypto.randomInt(pool.length);
            const picked = pool.splice(idx, 1)[0];
            chosen[picked] = (chosen[picked] ?? 0) + 1;
          }
          const dr = applyAction(this.state, pId, { type: 'discardCards', resources: chosen });
          if ('state' in dr) {
            this.state = dr.state;
            allEvents.push(...dr.events);
          }
        }
      }
    }

    if (this.state.phase === 'robber_move') {
      const hexChoices = this.state.board.hexOrder.filter((id) => id !== this.state.robberHexId);
      const targetHex = hexChoices[crypto.randomInt(hexChoices.length)];
      const r = applyAction(this.state, activeId, { type: 'moveRobber', hexId: targetHex });
      if ('state' in r) {
        this.state = r.state;
        allEvents.push(...r.events);
      }
    }

    if (this.state.phase === 'robber_steal' && this.state.robberCandidates.length > 0) {
      const victimId =
        this.state.robberCandidates[crypto.randomInt(this.state.robberCandidates.length)];
      const r = applyAction(
        this.state,
        activeId,
        { type: 'stealCard', victimId },
        this.makeCryptoRng(),
      );
      if ('state' in r) {
        this.state = r.state;
        allEvents.push(...r.events);
      }
    }

    if (this.state.phase === 'road_building') {
      while (this.state.phase === 'road_building') {
        const edges = getLegalRoadEdges(this.state, activeId);
        if (edges.length === 0) break;
        const e = edges[crypto.randomInt(edges.length)];
        const r = applyAction(this.state, activeId, { type: 'placeFreeRoad', edgeId: e });
        if (!('state' in r)) break;
        this.state = r.state;
        allEvents.push(...r.events);
      }
    }

    if (this.state.phase === 'main') {
      const r = applyAction(this.state, activeId, { type: 'endTurn' });
      if ('state' in r) {
        this.state = r.state;
        allEvents.push(...r.events);
      }
    } else if (this.state.phase === 'sbp') {
      const sbpId = getActivePlayerId(this.state);
      if (sbpId) {
        const r = applyAction(this.state, sbpId, { type: 'passSbp' });
        if ('state' in r) {
          this.state = r.state;
          allEvents.push(...r.events);
        }
      }
    }

    if (allEvents.length > 0) {
      this.broadcastEvents(allEvents);
    }
  }

  private placeRobberOnDesert(): void {
    const deserts = this.state.board.hexOrder.filter(
      (id) => this.state.board.hexes[id].terrain === 'desert',
    );
    this.state.robberHexId =
      deserts.length > 0
        ? deserts[crypto.randomInt(deserts.length)]
        : this.state.board.hexOrder[0];
  }

  private launchNewGame(): void {
    const ids = Object.values(this.state.players)
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => p.id);
    // Fisher-Yates using crypto.randomInt
    for (let i = ids.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const deckSeed = crypto.randomBytes(8).toString('hex');
    const deserts = this.state.board.hexOrder.filter(
      (id) => this.state.board.hexes[id].terrain === 'desert',
    );
    const robberPick = deserts.length > 0 ? crypto.randomInt(deserts.length) : 0;

    const started = startGameState(this.state, ids, deckSeed, robberPick);
    this.state = started.state;
    this.broadcastSnapshot();
  }

  private makeCryptoRng() {
    return {
      rollDice: () => ({
        d1: crypto.randomInt(1, 7),
        d2: crypto.randomInt(1, 7),
        seed: crypto.randomBytes(6).toString('hex'),
        rollId: crypto.randomUUID().slice(0, 12),
      }),
      pickIndex: (len: number) => (len > 0 ? crypto.randomInt(len) : 0),
      nextId: () => crypto.randomUUID().slice(0, 10),
    };
  }

  private handleGameAction(
    conn: ClientConn,
    playerId: string,
    clientSeq: number,
    action: GameAction,
  ): void {
    const res = applyAction(this.state, playerId, action, this.makeCryptoRng());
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
        if (this.state.players[reqId] && !this.state.players[reqId].connected) {
          this.scheduleAutoDiscard(reqId);
        }
      }
    }

    this.broadcastEvents(res.events, { playerId, clientSeq });
  }

  private syncPhaseTimers(): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.sbpTimer) {
      clearTimeout(this.sbpTimer);
      this.sbpTimer = null;
    }
    if (this.sbpAutoSkipTimer) {
      clearTimeout(this.sbpAutoSkipTimer);
      this.sbpAutoSkipTimer = null;
    }
    this.turnDeadline = null;
    this.sbpDeadline = null;

    if (this.state.phase === 'lobby' || this.state.phase === 'gameover') return;

    // SBP countdown + 1.5s auto-skip if no legal SBP action & no pending claims
    if (this.state.phase === 'sbp') {
      const sbpId = getActivePlayerId(this.state);
      const ms = this.state.settings.sbpDurationSec * 1000;
      this.sbpDeadline = Date.now() + ms;
      this.sbpTimer = setTimeout(() => {
        if (this.state.phase !== 'sbp') return;
        const cur = getActivePlayerId(this.state);
        if (!cur) return;
        const r = applyAction(this.state, cur, { type: 'passSbp' });
        if ('state' in r) {
          this.state = r.state;
          this.broadcastEvents(r.events);
        }
      }, ms);

      if (sbpId) {
        const p = this.state.players[sbpId];
        const hasPending = p ? sumResources(p.pendingClaims) > 0 : false;
        if (p && (!p.connected || (!hasPending && !canAffordAnySbpAction(this.state, sbpId)))) {
          this.sbpAutoSkipTimer = setTimeout(() => {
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
          }, this.config.sbpAutoSkipMs);
        }
      }
      return;
    }

    // Optional turn timer
    if (
      this.state.settings.turnTimerSec > 0 &&
      this.state.phase !== 'setup'
    ) {
      const activeId = getActivePlayerId(this.state);
      if (activeId) {
        const ms = this.state.settings.turnTimerSec * 1000;
        this.turnDeadline = Date.now() + ms;
        this.turnTimer = setTimeout(() => {
          const cur = getActivePlayerId(this.state);
          if (cur) this.autoResolveActiveTurn(cur);
        }, ms);
      }
    }
  }
}
