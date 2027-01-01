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
      className="wood-panel disconnect-banner"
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
                style={{ padding: '4px 9px', fontSize: 13 }}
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
