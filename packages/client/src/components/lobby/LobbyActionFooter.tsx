import React from 'react';
import { Check, Eye, Radio } from 'lucide-react';
import type { PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { requestAppFullscreen } from '../../utils/fullscreen.js';

interface LobbyActionFooterProps {
  isHost: boolean;
  self: PublicPlayerState | undefined;
  playerCount: number;
  minPlayers: number;
  canStart: boolean;
  isSpectator?: boolean;
  spectatorCount?: number;
}

export const LobbyActionFooter: React.FC<LobbyActionFooterProps> = ({
  isHost,
  self,
  playerCount,
  minPlayers,
  canStart,
  isSpectator = false,
  spectatorCount = 0,
}) => (
  <footer className="wood-panel" style={{ padding: 10 }}>
    {isSpectator ? (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          alignItems: 'center',
          justifyContent: 'center',
          padding: '4px 2px',
          textAlign: 'center',
        }}
      >
        <span
          style={{
            fontSize: 15,
            fontWeight: 800,
            color: 'var(--gold-bright)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Eye size={15} aria-hidden="true" />
          <span>Spectating</span>
        </span>
        <span
          style={{
            fontSize: 13,
            color: 'var(--text-muted)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Radio size={12} aria-hidden="true" />
          {spectatorCount} watching · waiting for the host to start
        </span>
      </div>
    ) : isHost ? (
      <button
        type="button"
        className="btn btn-primary"
        disabled={!canStart}
        onClick={() => {
          requestAppFullscreen();
          wsClient.send({ type: 'startGame' });
        }}
        style={{ width: '100%', padding: '11px 16px', fontSize: 16 }}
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
              fontSize: 14,
              fontWeight: 700,
              color: '#86efac',
              textAlign: 'center',
              marginBottom: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
            }}
          >
            <Check size={13} strokeWidth={2.75} aria-hidden="true" />
            <span>Ready — Waiting for Host to start…</span>
          </div>
        )}
        <button
          type="button"
          className={`btn ${self.ready ? 'btn-danger' : 'btn-success'}`}
          onClick={() => {
            if (!self.ready) requestAppFullscreen();
            wsClient.send({ type: 'ready', ready: !self.ready });
          }}
          style={{ width: '100%', padding: '11px 16px', fontSize: 16 }}
        >
          {self.ready ? 'Unready' : 'Ready'}
        </button>
      </div>
    ) : null}
  </footer>
);
