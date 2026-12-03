import React from 'react';
import type { ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { COLOR_HEX } from '../board/CatanBoard.js';

interface StealModalProps {
  gameState: ClientGameState;
}

export const StealModal: React.FC<StealModalProps> = ({ gameState }) => {
  return (
    <div
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '12px 18px',
        zIndex: 40,
        borderColor: '#ef4444',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 14, color: '#fecaca' }}>
        Pick a player to steal 1 random card from:
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {gameState.robberCandidates.map((cId) => {
          const p = gameState.players[cId];
          if (!p) return null;
          const pal = COLOR_HEX[p.color];
          return (
            <button
              key={cId}
              className="btn"
              onClick={() => wsClient.sendAction({ type: 'stealCard', victimId: cId })}
            >
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: pal.fill,
                  border: `1px solid ${pal.stroke}`,
                }}
              />
              {p.name} ({p.resourceCount} cards)
            </button>
          );
        })}
      </div>
    </div>
  );
};
