import React from 'react';
import type { ClientGameState, PlayableDevCardType } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

export const PLAYED_DEV_META: Array<{ type: PlayableDevCardType; label: string; short: string }> = [
  { type: 'knight', label: 'Knight', short: 'Knight' },
  { type: 'roadBuilding', label: 'Road Building', short: 'Road Bldg' },
  { type: 'yearOfPlenty', label: 'Year of Plenty', short: 'Yr Plenty' },
  { type: 'monopoly', label: 'Monopoly', short: 'Monopoly' },
];

interface UsedDevCardsPopoverProps {
  gameState: ClientGameState;
  selfId: string;
  onClose: () => void;
}

export const UsedDevCardsPopover: React.FC<UsedDevCardsPopoverProps> = ({
  gameState,
  selfId,
  onClose,
}) => (
  <div
    className="wood-panel"
    style={{
      position: 'absolute',
      top: 0,
      left: '100%',
      marginLeft: 8,
      width: 310,
      maxHeight: '72vh',
      overflowY: 'auto',
      padding: '10px 12px',
      zIndex: 45,
      boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
    }}
  >
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingBottom: 5,
        borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
      }}
    >
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--parchment)' }}>
          📜 Used Dev Cards
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Played across the game (Victory Points stay hidden)
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--text-muted)',
          cursor: 'pointer',
          fontSize: 14,
          lineHeight: 1,
          padding: '2px 4px',
        }}
        title="Close"
      >
        ✕
      </button>
    </div>

    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {gameState.turnOrder.map((pId) => {
        const p = gameState.players[pId];
        if (!p) return null;
        const used = p.playedDevCards;
        const pTotal = used
          ? used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly
          : 0;
        return (
          <div
            key={pId}
            style={{
              padding: '6px 8px',
              borderRadius: 7,
              background: 'rgba(0,0,0,0.25)',
              border: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontWeight: 700,
                  minWidth: 0,
                }}
              >
                <PlayerColorDot color={p.color} size={9} />
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {p.name}
                  {pId === selfId ? ' (You)' : ''}
                </span>
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: pTotal > 0 ? '#fde047' : 'var(--text-muted)',
                  flexShrink: 0,
                }}
              >
                {pTotal > 0 ? `${pTotal} used` : '0'}
              </span>
            </div>
            {pTotal > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {PLAYED_DEV_META.map((m) => {
                  const count = used?.[m.type] ?? 0;
                  if (count <= 0) return null;
                  return (
                    <span
                      key={m.type}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid rgba(255,255,255,0.12)',
                        fontSize: 11.5,
                      }}
                      title={`${m.label}: used ${count}`}
                    >
                      <img
                        src={assetManager.getUrl(`dev_${m.type}`)}
                        alt={m.label}
                        style={{
                          width: 15,
                          height: 21,
                          objectFit: 'cover',
                          borderRadius: 2,
                        }}
                      />
                      <span>{m.short}</span>
                      <strong style={{ color: '#fde047' }}>×{count}</strong>
                    </span>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>None yet</div>
            )}
          </div>
        );
      })}
    </div>
  </div>
);
