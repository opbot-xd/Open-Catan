import type { PlayerColor } from '@catan/shared';
import type { WebSocket } from 'ws';

export interface ClientConn {
  ws: WebSocket;
  playerId: string | null;
  lastSeen: number;
  ip: string;
  connectedAt: number;
}

export interface DisconnectedSeatSummary {
  id: string;
  name: string;
  color: PlayerColor;
}
