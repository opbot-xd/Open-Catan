import React, { useEffect, useState } from 'react';
import { RESOURCES, type Resource, type ResourceCounts } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface DiscardModalProps {
  required: number;
  hand: ResourceCounts;
}

export const DiscardModal: React.FC<DiscardModalProps> = ({ required, hand }) => {
  const [selected, setSelected] = useState<ResourceCounts>({
    lumber: 0,
    brick: 0,
    wool: 0,
    grain: 0,
    ore: 0,
  });

  useEffect(() => {
    setSelected({ lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 });
  }, [required]);

  const totalSelected = RESOURCES.reduce((sum, r) => sum + selected[r], 0);

  const adjust = (r: Resource, delta: number) => {
    setSelected((prev) => {
      const next = Math.max(0, Math.min(hand[r], prev[r] + delta));
      return { ...prev, [r]: next };
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.68)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 8000,
      }}
    >
      <div className="wood-panel" style={{ width: 380, padding: 20, borderColor: '#ef4444' }}>
        <h3 style={{ margin: '0 0 6px', color: '#fecaca' }}>
          Robber Rolled a 7 — Discard {required} Cards
        </h3>
        <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--text-muted)' }}>
          You hold more than 7 cards. Choose {required} cards to return to the bank.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {RESOURCES.map((r) => (
            <div
              key={r}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                borderRadius: 8,
                background: 'rgba(0,0,0,0.3)',
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {RESOURCE_LABEL[r]} <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>(have {hand[r]})</span>
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn" style={{ padding: '4px 10px' }} onClick={() => adjust(r, -1)}>
                  −
                </button>
                <strong style={{ width: 20, textAlign: 'center' }}>{selected[r]}</strong>
                <button
                  className="btn"
                  style={{ padding: '4px 10px' }}
                  disabled={totalSelected >= required || selected[r] >= hand[r]}
                  onClick={() => adjust(r, 1)}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>

        <button
          className="btn btn-primary"
          disabled={totalSelected !== required}
          style={{ width: '100%', marginTop: 14, padding: '10px 14px' }}
          onClick={() => wsClient.sendAction({ type: 'discardCards', resources: selected })}
        >
          Discard ({totalSelected} / {required})
        </button>
      </div>
    </div>
  );
};
