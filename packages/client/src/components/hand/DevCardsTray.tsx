import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { ScrollText, Star } from 'lucide-react';
import type {
  ClientGameState,
  DevCardInstance,
  DevCardType,
  PlayerState,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import {
  DEV_CARD_META,
  getDevCardAssetKey,
  getDevCardLabel,
  getDevCardShortTitle,
} from '../../utils/devCards.js';
import { DevCardIcon } from '../common/DevCardIcon.js';

interface DevCardsTrayProps {
  gameState: ClientGameState;
  self: PlayerState;
  canPlayDevPhase: boolean;
  onPlayDev: (type: DevCardType) => void;
}

interface GroupedDevCard {
  key: string;
  card: DevCardInstance;
  count: number;
  isNew: boolean;
  playable: boolean;
}

export const DevCardsTray: React.FC<DevCardsTrayProps> = React.memo(
  ({ gameState, self, canPlayDevPhase, onPlayDev }) => {
    const groups = useMemo<GroupedDevCard[]>(() => {
      const map = new Map<string, GroupedDevCard>();
      for (const c of self.devCards) {
        const isNew = c.boughtTurn >= gameState.turnNumber;
        const playable = c.type !== 'vp' && !isNew && canPlayDevPhase;
        const key = `${c.type}:${isNew ? 'new' : 'ready'}:${
          c.type === 'vp' ? getDevCardAssetKey(c) : ''
        }`;
        const existing = map.get(key);
        if (existing) {
          existing.count++;
        } else {
          map.set(key, {
            key,
            card: c,
            count: 1,
            isNew,
            playable,
          });
        }
      }

      const rank = (g: GroupedDevCard) => {
        if (g.playable) return 0;
        if (g.card.type !== 'vp' && !g.isNew) return 1;
        if (g.isNew) return 2;
        return 3; // vp
      };

      return Array.from(map.values()).sort((a, b) => rank(a) - rank(b));
    }, [self.devCards, gameState.turnNumber, canPlayDevPhase]);

    const anyPlayable = groups.some((g) => g.playable);

    if (self.devCards.length === 0) return null;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '0 2px',
          }}
        >
          <span
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: 'var(--parchment)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <ScrollText size={14} color="var(--gold)" aria-hidden="true" />
            <span>Dev Cards ({self.devCards.length})</span>
          </span>
          {anyPlayable && (
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: '#fde047',
              }}
            >
              Click highlighted card to play
            </span>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            overflowX: 'auto',
            padding: '8px 4px 6px',
          }}
        >
          {groups.map((group) => {
            const { card, count, isNew, playable } = group;
            const meta = DEV_CARD_META[card.type];
            const shortTitle = getDevCardShortTitle(card);
            const fullLabel = getDevCardLabel(card);
            const statusText =
              card.type === 'vp'
                ? 'passive Victory Point'
                : isNew
                  ? 'bought this turn, playable next turn'
                  : playable
                    ? 'playable now, click to play'
                    : self.playedDevThisTurn
                      ? '1 dev card per turn limit reached'
                      : 'wait for your turn';

            return (
              <div
                key={group.key}
                style={{ position: 'relative', flexShrink: 0, width: 84, height: 120 }}
              >
                {count > 1 && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      transform: 'translate(3px, -3px) rotate(3deg)',
                      borderRadius: 8,
                      background: '#2a1d14',
                      border: `1px solid ${meta.accent}66`,
                      boxShadow: '0 3px 8px rgba(0,0,0,0.45)',
                      pointerEvents: 'none',
                    }}
                  />
                )}

                <motion.button
                  type="button"
                  aria-disabled={!playable}
                  aria-label={`${fullLabel}${count > 1 ? `, ${count} held` : ''}, ${statusText}`}
                  onClick={() => playable && onPlayDev(card.type)}
                  whileHover={{ y: -5 }}
                  whileTap={playable ? { y: -1 } : undefined}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className={playable ? 'dev-card-playable' : undefined}
                  style={{
                    position: 'relative',
                    width: 84,
                    height: 120,
                    padding: 0,
                    background: '#1b120c',
                    border: playable
                      ? undefined
                      : `1.5px solid ${card.type === 'vp' ? 'rgba(250, 204, 21, 0.55)' : 'rgba(255, 255, 255, 0.22)'}`,
                    borderRadius: 8,
                    cursor: playable ? 'pointer' : 'default',
                    overflow: 'hidden',
                    display: 'block',
                    boxShadow: playable ? undefined : '0 6px 14px rgba(0,0,0,0.55)',
                    opacity: playable || card.type === 'vp' ? 1 : 0.78,
                  }}
                >
                  <img
                    src={assetManager.getUrl(getDevCardAssetKey(card))}
                    alt={fullLabel}
                    draggable={false}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />

                  {/* Top-left status pill */}
                  {playable && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        left: 4,
                        background: 'linear-gradient(180deg, #fde047 0%, #eab308 100%)',
                        color: '#1c1308',
                        fontSize: 11,
                        fontWeight: 900,
                        letterSpacing: 0.4,
                        padding: '1.5px 5px',
                        borderRadius: 4,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.6)',
                      }}
                    >
                      PLAY
                    </span>
                  )}
                  {!playable && isNew && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        left: 4,
                        background: '#991b1b',
                        color: '#fecaca',
                        border: '1px solid rgba(248, 113, 113, 0.6)',
                        fontSize: 11,
                        fontWeight: 800,
                        letterSpacing: 0.3,
                        padding: '1.5px 5px',
                        borderRadius: 4,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.6)',
                      }}
                    >
                      NEW
                    </span>
                  )}
                  {card.type === 'vp' && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        left: 4,
                        background: 'rgba(28, 19, 8, 0.9)',
                        color: '#fde047',
                        border: '1px solid rgba(250, 204, 21, 0.7)',
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '1.5px 5px',
                        borderRadius: 4,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.6)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                      }}
                    >
                      <Star size={9} fill="#fde047" color="#fde047" aria-hidden="true" />
                      <span>+1 VP</span>
                    </span>
                  )}

                  {/* Top-right stack count badge */}
                  {count > 1 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        minWidth: 22,
                        height: 20,
                        padding: '0 5px',
                        borderRadius: 999,
                        background: 'rgba(15, 11, 8, 0.92)',
                        border: `1.5px solid ${meta.accent}`,
                        color: '#fef08a',
                        fontSize: 12,
                        fontWeight: 900,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 2px 5px rgba(0,0,0,0.65)',
                      }}
                    >
                      ×{count}
                    </span>
                  )}

                  {/* Dark gradient bottom title plate */}
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: 0,
                      padding: '18px 4px 5px',
                      background:
                        'linear-gradient(180deg, rgba(12,9,7,0) 0%, rgba(12,9,7,0.88) 45%, rgba(12,9,7,0.97) 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 3,
                    }}
                  >
                    <DevCardIcon type={card.type} size={11} color={meta.accent} />
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 800,
                        color: '#f8fafc',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        textShadow: '0 1px 2px rgba(0,0,0,0.9)',
                      }}
                    >
                      {shortTitle}
                    </span>
                  </div>
                </motion.button>
              </div>
            );
          })}
        </div>
      </div>
    );
  },
);
