import React from 'react';
import { RESOURCES, type ClientGameState, type Resource } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface BankPanelProps {
  gameState: ClientGameState;
}

export const BankPanel: React.FC<BankPanelProps> = ({ gameState }) => {
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const self = gameState.self;
  const pending: Record<Resource, number> = diceVisualSettled && self
    ? self.pendingClaims
    : { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };

  const totalPending = RESOURCES.reduce((s, r) => s + (pending[r] ?? 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--parchment)' }}>Bank Stock</span>
        {totalPending > 0 && (
          <button
            className="btn btn-primary"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => wsClient.sendAction({ type: 'claimAll' })}
          >
            Collect All (+{totalPending})
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {RESOURCES.map((r) => {
          const claimable = pending[r] ?? 0;
          return (
            <button
              key={r}
              type="button"
              disabled={claimable <= 0}
              onClick={() => claimable > 0 && wsClient.sendAction({ type: 'claimResource', resource: r })}
              className={claimable > 0 ? 'pulse-glow' : ''}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: 8,
                borderRadius: 10,
                border: `2px solid ${claimable > 0 ? '#fde047' : 'rgba(255,255,255,0.1)'}`,
                background: claimable > 0 ? 'rgba(234, 179, 8, 0.18)' : 'rgba(0,0,0,0.25)',
                color: 'var(--text-main)',
                cursor: claimable > 0 ? 'pointer' : 'default',
                textAlign: 'left',
              }}
            >
              <img
                src={assetManager.getUrl(`card_${r}`)}
                alt={RESOURCE_LABEL[r]}
                style={{ width: 34, height: 48, objectFit: 'cover', borderRadius: 4 }}
              />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{RESOURCE_LABEL[r]}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {gameState.bank[r]} / 24
                </div>
                {claimable > 0 && (
                  <div style={{ fontSize: 11, fontWeight: 800, color: '#fde047' }}>
                    Click: +{claimable}
                  </div>
                )}
              </div>
            </button>
          );
        })}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: 8,
            borderRadius: 10,
            border: '2px solid rgba(255,255,255,0.1)',
            background: 'rgba(0,0,0,0.25)',
          }}
        >
          <img
            src={assetManager.getUrl('dev_back')}
            alt="Dev Deck"
            style={{ width: 28, height: 40, objectFit: 'cover', borderRadius: 4 }}
          />
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>Dev Deck</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {gameState.devDeckCount} left
            </div>
          </div>
        </div>
      </div>

      {self && (
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            color: 'var(--text-muted)',
            marginTop: 4,
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={self.autoCollect}
            onChange={(e) => wsClient.send({ type: 'setAutoCollect', autoCollect: e.target.checked })}
          />
          <span>Auto-collect dice resources (skip manual claiming)</span>
        </label>
      )}
    </div>
  );
};
