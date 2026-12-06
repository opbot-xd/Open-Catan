import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';

interface DisconnectBannerProps {
  disconnectedPlayers: PublicPlayerState[];
  activeId: string | null;
  activeDisconnectedSec: number;
  now: number;
}

export const DisconnectBanner: React.FC<DisconnectBannerProps> = ({
  disconnectedPlayers,
  activeId,
  activeDisconnectedSec,
  now,
}) => {
  if (disconnectedPlayers.length === 0) return null;

  return (
    <div
      role="alert"
      className="wood-panel"
      style={{
        position: 'absolute',
        bottom: 12,
        right: 12,
        padding: '8px 12px',
        borderColor: '#ef4444',
        fontSize: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        zIndex: 35,
      }}
    >
      {disconnectedPlayers.map((dp) => {
        const sec = dp.disconnectedAt ? Math.floor((now - dp.disconnectedAt) / 1000) : 0;
        return (
          <div key={dp.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                color: '#fecaca',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <AlertTriangle size={13} color="#f87171" aria-hidden="true" />
              <span>
                {dp.name} disconnected ({sec}s)
              </span>
            </span>
            {dp.id === activeId && activeDisconnectedSec >= 60 && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={() => wsClient.send({ type: 'skipTurn' })}
              >
                Skip their turn
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
