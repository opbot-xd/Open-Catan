import type { PlayerColor } from '@catan/shared';
import type { WebSocket } from 'ws';

export interface ClientConn {
  ws: WebSocket;
  playerId: string | null;
  /** True for read-only observers: no seat, no token, never mutated by game actions. */
  isSpectator: boolean;
  lastSeen: number;
  ip: string;
  connectedAt: number;
}

export interface DisconnectedSeatSummary {
  id: string;
  name: string;
  color: PlayerColor;
}
