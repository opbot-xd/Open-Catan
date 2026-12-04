import React from 'react';
import type { PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { requestAppFullscreen } from '../../utils/fullscreen.js';

interface LobbyActionFooterProps {
  isHost: boolean;
  self: PublicPlayerState | undefined;
  playerCount: number;
  minPlayers: number;
  canStart: boolean;
}

export const LobbyActionFooter: React.FC<LobbyActionFooterProps> = ({
  isHost,
  self,
  playerCount,
  minPlayers,
  canStart,
}) => (
  <div className="wood-panel" style={{ padding: 10 }}>
    {isHost ? (
      <button
        className="btn btn-primary"
        disabled={!canStart}
        onClick={() => {
          requestAppFullscreen();
          wsClient.send({ type: 'startGame' });
        }}
        style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
      >
        {playerCount < minPlayers
          ? `Need at least ${minPlayers} players`
          : !canStart
            ? 'Waiting for everyone to Ready…'
            : 'Start Game'}
      </button>
    ) : self ? (
      <div>
        {self.ready && (
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: '#86efac',
              textAlign: 'center',
              marginBottom: 6,
            }}
          >
            ✓ Ready — Waiting for Host to start…
          </div>
        )}
        <button
          className={`btn ${self.ready ? 'btn-danger' : 'btn-success'}`}
          onClick={() => {
            if (!self.ready) requestAppFullscreen();
            wsClient.send({ type: 'ready', ready: !self.ready });
          }}
          style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
        >
          {self.ready ? 'Unready' : 'Ready'}
        </button>
      </div>
    ) : null}
  </div>
);
