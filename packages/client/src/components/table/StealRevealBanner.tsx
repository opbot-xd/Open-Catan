import React from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';
import type { ClientGameState } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import type { StealReveal } from '../../store/types.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface StealRevealBannerProps {
  gameState: ClientGameState;
  selfId: string | null;
  stealReveal: StealReveal;
  onDismiss: () => void;
}

export const StealRevealBanner: React.FC<StealRevealBannerProps> = ({
  gameState,
  selfId,
  stealReveal,
  onDismiss,
}) => {
  const isThief = selfId === stealReveal.thiefId;
  const isVictim = selfId === stealReveal.victimId;
  const showCard = (isThief || isVictim) && !!stealReveal.resource;
  const thiefName = gameState.players[stealReveal.thiefId]?.name ?? 'Player';
  const victimName = gameState.players[stealReveal.victimId]?.name ?? 'Player';
  const res = stealReveal.resource;

  if (showCard && res) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 64,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 70,
          pointerEvents: 'auto',
          padding: '12px 16px',
          borderColor: isVictim ? '#ef4444' : '#eab308',
          boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          maxWidth: 'calc(100% - 16px)',
          width: 'min(440px, calc(100% - 16px))',
        }}
      >
        <div style={{ position: 'relative', flexShrink: 0 }}>
          <img
            src={assetManager.getUrl(`card_${res}`)}
            alt={RESOURCE_LABEL[res]}
            style={{
              width: 44,
              height: 62,
              objectFit: 'cover',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.25)',
              display: 'block',
            }}
          />
          <span
            style={{
              position: 'absolute',
              top: -6,
              right: -6,
              padding: '1px 6px',
              borderRadius: 4,
              fontSize: 13,
              fontWeight: 800,
              color: '#fff',
              background: isThief ? '#16a34a' : '#dc2626',
              boxShadow: '0 2px 6px rgba(0,0,0,0.55)',
            }}
          >
            {isThief ? '+1' : '−1'}
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div
            style={{
              fontSize: 16,
              fontWeight: 800,
              color: isThief ? '#fde047' : '#fca5a5',
            }}
          >
            {isThief
              ? `You snatched 1 ${RESOURCE_LABEL[res]} from ${victimName}!`
              : `${thiefName} snatched 1 ${RESOURCE_LABEL[res]} from you!`}
          </div>
          <div
            style={{
              fontSize: 13.5,
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Lock size={11} aria-hidden="true" />
            <span>Only visible to you and {isThief ? victimName : thiefName}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss steal notification"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            cursor: 'pointer',
            padding: 4,
            borderRadius: 4,
            alignSelf: 'flex-start',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          title="Dismiss"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 64,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 70,
        pointerEvents: 'auto',
        padding: '8px 14px',
        borderColor: 'rgba(239, 68, 68, 0.55)',
        boxShadow: '0 6px 20px rgba(0,0,0,0.55)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 15,
        fontWeight: 700,
        maxWidth: 'calc(100% - 16px)',
        width: 'max-content',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <ShieldAlert size={14} color="#fca5a5" aria-hidden="true" />
        <span>
          {thiefName} stole 1 card from {victimName}.
        </span>
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss steal notification"
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--text-muted)',
          cursor: 'pointer',
          padding: 4,
          borderRadius: 4,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
        title="Dismiss"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
};
