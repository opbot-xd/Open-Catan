import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { Crown, Layers, ScrollText, X } from 'lucide-react';
import type { ClientGameState, DevCardInstance, PlayableDevCardType } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import {
  DEV_CARD_META,
  getDevCardAssetKey,
  getDevCardLabel,
  getDevCardShortTitle,
} from '../../utils/devCards.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

const PLAYED_DEV_META: Array<{ type: PlayableDevCardType; label: string; short: string }> = [
  { type: 'knight', label: 'Knight', short: 'Knight' },
  { type: 'roadBuilding', label: 'Road Building', short: 'Road Bldg' },
  { type: 'yearOfPlenty', label: 'Year of Plenty', short: 'Yr Plenty' },
  { type: 'monopoly', label: 'Monopoly', short: 'Monopoly' },
];

interface UsedDevCardsPopoverProps {
  gameState: ClientGameState;
  selfId: string | null;
  onClose: () => void;
}

export const UsedDevCardsPopover: React.FC<UsedDevCardsPopoverProps> = ({
  gameState,
  selfId,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <motion.div
      role="dialog"
      aria-label="Development cards table overview"
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 0,
        left: '100%',
        marginLeft: 10,
        width: 440,
        maxWidth: 'calc(100vw - 320px)',
        maxHeight: '78vh',
        overflowY: 'auto',
        padding: '12px 14px',
        zIndex: 45,
        boxShadow: '0 14px 38px rgba(0,0,0,0.72)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingBottom: 7,
          borderBottom: '1px solid rgba(212, 168, 92, 0.24)',
        }}
      >
        <div>
          <div
            style={{
              fontSize: 16,
              fontWeight: 800,
              color: 'var(--parchment)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <ScrollText size={16} color="var(--gold)" aria-hidden="true" />
            <span>Dev Cards Table Overview</span>
          </div>
          <div style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
            Held hands &amp; played cards across the table
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              fontSize: 13,
              fontWeight: 800,
              padding: '3px 8px',
              borderRadius: 4,
              background: 'rgba(234, 179, 8, 0.16)',
              border: '1px solid rgba(234, 179, 8, 0.45)',
              color: '#fde047',
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Layers size={11} aria-hidden="true" />
            <span>{gameState.devDeckCount} in deck</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close development cards overview"
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: 4,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 4,
            }}
            title="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {gameState.turnOrder.map((pId) => {
          const p = gameState.players[pId];
          if (!p) return null;
          const used = p.playedDevCards;
          const pTotal = used
            ? used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly
            : 0;

          const selfGrouped: Array<{
            key: string;
            card: DevCardInstance;
            count: number;
            isNew: boolean;
          }> = [];
          if (pId === selfId && gameState.self) {
            const map = new Map<
              string,
              { key: string; card: DevCardInstance; count: number; isNew: boolean }
            >();
            for (const c of gameState.self.devCards) {
              const isNew = c.boughtTurn >= gameState.turnNumber;
              const key = `${c.type}:${isNew ? 'new' : 'ready'}:${
                c.type === 'vp' ? getDevCardAssetKey(c) : ''
              }`;
              const ex = map.get(key);
              if (ex) ex.count++;
              else map.set(key, { key, card: c, count: 1, isNew });
            }
            selfGrouped.push(...map.values());
          }

          return (
            <div
              key={pId}
              style={{
                padding: '9px 10px',
                borderRadius: 9,
                background: 'rgba(0,0,0,0.28)',
                border: `1px solid ${pId === selfId ? 'rgba(234, 179, 8, 0.32)' : 'rgba(255,255,255,0.09)'}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {/* Player Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontSize: 14.5,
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
                  <PlayerColorDot color={p.color} size={10} />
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
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-muted)', flexShrink: 0 }}>
                  <strong style={{ color: p.devCardCount > 0 ? '#f8fafc' : 'var(--text-muted)' }}>
                    {p.devCardCount}
                  </strong>{' '}
                  held ·{' '}
                  <strong style={{ color: pTotal > 0 ? '#fde047' : 'var(--text-muted)' }}>
                    {pTotal}
                  </strong>{' '}
                  played
                </span>
              </div>

              {/* Held Cards */}
              {p.devCardCount > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: 0.4 }}>
                    {pId === selfId
                      ? 'HELD IN YOUR HAND'
                      : `HIDDEN IN HAND (${p.devCardCount})`}
                  </div>

                  {pId === selfId ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                      {selfGrouped.map(({ key, card, count, isNew }) => {
                        const meta = DEV_CARD_META[card.type];
                        return (
                          <div
                            key={key}
                            style={{
                              position: 'relative',
                              width: 56,
                              height: 80,
                              borderRadius: 6,
                              overflow: 'hidden',
                              border: `1.5px solid ${meta.accent}`,
                              boxShadow: '0 4px 10px rgba(0,0,0,0.45)',
                            }}
                            title={getDevCardLabel(card)}
                          >
                            <img
                              src={assetManager.getUrl(getDevCardAssetKey(card))}
                              alt={getDevCardLabel(card)}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                            {isNew && (
                              <span
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  left: 3,
                                  padding: '0 4px',
                                  borderRadius: 3,
                                  background: '#991b1b',
                                  color: '#fecaca',
                                  fontSize: 10,
                                  fontWeight: 800,
                                }}
                              >
                                NEW
                              </span>
                            )}
                            {card.type === 'vp' && (
                              <span
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  left: 3,
                                  padding: '0 4px',
                                  borderRadius: 3,
                                  background: 'rgba(28,19,8,0.88)',
                                  color: '#fde047',
                                  fontSize: 10,
                                  fontWeight: 800,
                                }}
                              >
                                +1 VP
                              </span>
                            )}
                            {count > 1 && (
                              <span
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  right: 3,
                                  padding: '0 4px',
                                  borderRadius: 999,
                                  background: 'rgba(12,9,7,0.9)',
                                  border: `1px solid ${meta.accent}`,
                                  color: '#fde047',
                                  fontSize: 11.5,
                                  fontWeight: 900,
                                }}
                              >
                                ×{count}
                              </span>
                            )}
                            <div
                              style={{
                                position: 'absolute',
                                left: 0,
                                right: 0,
                                bottom: 0,
                                padding: '10px 2px 3px',
                                background:
                                  'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.94) 55%)',
                                fontSize: 11,
                                fontWeight: 800,
                                color: '#f8fafc',
                                textAlign: 'center',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {getDevCardShortTitle(card)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div
                        style={{
                          position: 'relative',
                          height: 58,
                          width: 40 + (Math.min(6, p.devCardCount) - 1) * 18,
                        }}
                      >
                        {Array.from({ length: Math.min(6, p.devCardCount) }).map((_, idx) => {
                          const shown = Math.min(6, p.devCardCount);
                          const angle = shown === 1 ? 0 : -10 + (20 / (shown - 1)) * idx;
                          return (
                            <img
                              key={idx}
                              src={assetManager.getUrl('dev_back')}
                              alt="Hidden Development Card"
                              style={{
                                position: 'absolute',
                                left: idx * 18,
                                top: 0,
                                width: 40,
                                height: 56,
                                objectFit: 'cover',
                                borderRadius: 5,
                                border: '1px solid rgba(212, 168, 92, 0.55)',
                                transform: `rotate(${angle}deg)`,
                                boxShadow: '0 3px 8px rgba(0,0,0,0.55)',
                              }}
                            />
                          );
                        })}
                      </div>
                      {p.devCardCount > 6 && (
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 4,
                            background: 'rgba(255,255,255,0.1)',
                            fontSize: 13,
                            fontWeight: 800,
                            color: 'var(--parchment)',
                          }}
                        >
                          +{p.devCardCount - 6} more
                        </span>
                      )}
                      {p.revealedVPCards !== undefined && p.revealedVPCards > 0 && (
                        <span
                          style={{
                            padding: '3px 8px',
                            borderRadius: 4,
                            background: 'rgba(250, 204, 21, 0.2)',
                            border: '1px solid rgba(250, 204, 21, 0.6)',
                            color: '#fde047',
                            fontSize: 13,
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Crown size={11} aria-hidden="true" />
                          <span>
                            +{p.revealedVPCards} Victory Point card{p.revealedVPCards > 1 ? 's' : ''} revealed
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Played Cards */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: 0.4 }}>
                  PLAYED CARDS
                </div>
                {pTotal > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                    {PLAYED_DEV_META.map((m) => {
                      const count = used?.[m.type] ?? 0;
                      if (count <= 0) return null;
                      const meta = DEV_CARD_META[m.type];
                      return (
                        <div
                          key={m.type}
                          style={{
                            position: 'relative',
                            width: 56,
                            height: 80,
                            borderRadius: 6,
                            overflow: 'hidden',
                            border: `1.5px solid ${meta.accent}99`,
                            boxShadow: '0 4px 10px rgba(0,0,0,0.45)',
                          }}
                          title={`${m.label}: played ${count}`}
                        >
                          <img
                            src={assetManager.getUrl(`dev_${m.type}`)}
                            alt={m.label}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                          <span
                            style={{
                              position: 'absolute',
                              top: 3,
                              right: 3,
                              padding: '0 5px',
                              borderRadius: 999,
                              background: 'rgba(12,9,7,0.92)',
                              border: `1.5px solid ${meta.accent}`,
                              color: '#fde047',
                              fontSize: 12,
                              fontWeight: 900,
                            }}
                          >
                            ×{count}
                          </span>
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              right: 0,
                              bottom: 0,
                              padding: '10px 2px 3px',
                              background:
                                'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.94) 55%)',
                              fontSize: 11,
                              fontWeight: 800,
                              color: '#f8fafc',
                              textAlign: 'center',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {m.short}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>None played yet</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
};
