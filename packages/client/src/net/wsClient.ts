import type { ClientMessage, GameAction, ServerMessage } from '@catan/shared';
import { useGameStore } from '../store/gameStore.js';

const STORAGE_TOKEN_KEY = 'catan_player_token_v1';
const STORAGE_ROOM_KEY = 'catan_room_code_v1';
const STORAGE_NAME_KEY = 'catan_player_name_v1';
const STORAGE_SPECTATE_KEY = 'catan_spectate_v1';

type ErrorSoundHook = () => void;

class WsClient {
  private ws: WebSocket | null = null;
  private roomCode = '';
  private playerName = '';
  private reconnectDelay = 250;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private manualClose = false;
  private spectating = false;
  private clientSeq = 1;
  private serverTimeOffsetMs = 0;
  private onErrorSound: ErrorSoundHook | null = null;

  getSavedRoomCode(): string {
    return localStorage.getItem(STORAGE_ROOM_KEY) ?? '';
  }

  getSavedName(): string {
    return localStorage.getItem(STORAGE_NAME_KEY) ?? '';
  }

  getSavedToken(): string | undefined {
    return localStorage.getItem(STORAGE_TOKEN_KEY) ?? undefined;
  }

  getSavedSpectate(): boolean {
    return localStorage.getItem(STORAGE_SPECTATE_KEY) === '1';
  }

  setErrorSoundHook(cb: ErrorSoundHook | null): void {
    this.onErrorSound = cb;
  }

  connect(roomCode: string, playerName?: string): void {
    this.roomCode = roomCode;
    this.spectating = false;
    localStorage.removeItem(STORAGE_SPECTATE_KEY);
    if (playerName !== undefined) {
      this.playerName = playerName;
      localStorage.setItem(STORAGE_NAME_KEY, playerName);
    } else {
      this.playerName = this.getSavedName();
    }
    localStorage.setItem(STORAGE_ROOM_KEY, roomCode);

    this.manualClose = false;
    this.openSocket(false);
  }

  spectate(roomCode: string): void {
    this.roomCode = roomCode;
    this.spectating = true;
    localStorage.setItem(STORAGE_ROOM_KEY, roomCode);
    localStorage.setItem(STORAGE_SPECTATE_KEY, '1');
    this.manualClose = false;
    this.openSocket(false);
  }

  disconnect(): void {
    this.manualClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    useGameStore.getState().resetSession();
  }

  forgetRoom(): void {
    localStorage.removeItem(STORAGE_ROOM_KEY);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_SPECTATE_KEY);
    this.spectating = false;
    this.disconnect();
  }

  private openSocket(isReconnect: boolean): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const store = useGameStore.getState();
    store.setWsStatus(isReconnect ? 'reconnecting' : 'connecting');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectDelay = 250;
      useGameStore.getState().setWsStatus('connected');

      this.send({
        type: 'hello',
        roomCode: this.roomCode,
        playerToken: this.spectating ? undefined : this.getSavedToken(),
        name: this.spectating ? undefined : this.playerName || undefined,
        spectate: this.spectating || undefined,
      });

      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', t: performance.now() });
      }, 3000);
    };

    ws.onmessage = (evt) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(evt.data as string) as ServerMessage;
      } catch {
        return;
      }
      this.handleServerMessage(msg);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (!this.manualClose) {
        useGameStore.getState().setWsStatus('reconnecting');
        const delay = this.reconnectDelay;
        this.reconnectDelay = Math.min(1000, this.reconnectDelay * 2);
        this.reconnectTimer = window.setTimeout(() => {
          this.openSocket(true);
        }, delay);
      }
    };
  }

  private handleServerMessage(msg: ServerMessage): void {
    const store = useGameStore.getState();

    switch (msg.type) {
      case 'welcome': {
        if (msg.playerToken) {
          localStorage.setItem(STORAGE_TOKEN_KEY, msg.playerToken);
        }
        store.applyWelcome({
          playerId: msg.playerId,
          role: msg.role,
          spectatorCount: msg.spectatorCount,
          state: msg.state,
          llmBotsAvailable: msg.llmBotsAvailable,
          maxLlmBots: msg.maxLlmBots,
        });
        return;
      }

      case 'authError': {
        store.setAuthError(msg.reason, msg.disconnectedSeats ?? []);
        store.addToast(msg.reason, 'error');
        this.onErrorSound?.();
        // Don't auto-reconnect loop on wrong room code
        this.manualClose = true;
        return;
      }

      case 'snapshot': {
        store.applySnapshot({
          state: msg.state,
          turnDeadline: msg.turnDeadline,
          sbpDeadline: msg.sbpDeadline,
        });
        return;
      }

      case 'events': {
        const curVersion = store.gameState?.stateVersion ?? 0;
        if (curVersion > 0 && msg.stateVersion > curVersion + 1) {
          this.send({ type: 'requestSnapshot' });
          return;
        }
        store.applyEvents({
          events: msg.events,
          patch: msg.patch,
          turnDeadline: msg.turnDeadline,
          sbpDeadline: msg.sbpDeadline,
        });
        return;
      }

      case 'actionRejected': {
        store.addToast(msg.reason, 'error');
        this.onErrorSound?.();
        return;
      }

      case 'presence': {
        store.updatePresence(msg.players, msg.stateVersion, msg.spectatorCount);
        return;
      }

      case 'botStatus': {
        store.setBotStatus(msg.botId, msg.thinking, msg.banter);
        return;
      }

      case 'chat':
      case 'emoji':
        return;

      case 'pong': {
        const rtt = Math.max(1, Math.round(performance.now() - msg.t));
        this.serverTimeOffsetMs = msg.serverTime + rtt / 2 - Date.now();
        store.setRttMs(rtt);
        return;
      }
    }
  }

  getEstimatedServerNow(): number {
    return Date.now() + this.serverTimeOffsetMs;
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  sendAction(action: GameAction): void {
    this.send({
      type: 'action',
      clientSeq: this.clientSeq++,
      action,
    });
  }

  claimSeat(roomCode: string, seatId: string, seatName: string): void {
    this.roomCode = roomCode;
    localStorage.setItem(STORAGE_ROOM_KEY, roomCode);
    this.manualClose = false;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      this.ws = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'claimSeat', roomCode, seatId, seatName }));
      };
      ws.onmessage = (evt) => {
        try {
          this.handleServerMessage(JSON.parse(evt.data as string) as ServerMessage);
        } catch {
          // ignore
        }
      };
    } else {
      this.send({ type: 'claimSeat', roomCode, seatId, seatName });
    }
  }
}

export const wsClient = new WsClient();
