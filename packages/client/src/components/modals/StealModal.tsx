import React from 'react';
import type { ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface StealModalProps {
  gameState: ClientGameState;
}

export const StealModal: React.FC<StealModalProps> = ({ gameState }) => {
  return (
    <div
      role="dialog"
      aria-labelledby="steal-modal-title"
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '12px 18px',
        zIndex: 40,
        pointerEvents: 'auto',
        borderColor: '#ef4444',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <div id="steal-modal-title" style={{ fontWeight: 700, fontSize: 16, color: '#fecaca' }}>
        Pick a player to steal 1 random card from:
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {gameState.robberCandidates.map((cId) => {
          const p = gameState.players[cId];
          if (!p) return null;
          return (
            <button
              key={cId}
              type="button"
              className="btn"
              onClick={() => wsClient.sendAction({ type: 'stealCard', victimId: cId })}
            >
              <PlayerColorDot color={p.color} size={10} />
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
