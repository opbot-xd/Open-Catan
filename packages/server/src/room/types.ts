import type { PlayerColor } from '@catan/shared';
import type { WebSocket } from 'ws';

export interface ClientConn {
  ws: WebSocket;
  playerId: string | null;
  lastSeen: number;
}

export interface DisconnectedSeatSummary {
  id: string;
  name: string;
  color: PlayerColor;
}
