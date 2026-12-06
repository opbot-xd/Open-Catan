import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Clock, Crown, Lock, ScrollText, Sparkles, Star } from 'lucide-react';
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
  getDevCardDescription,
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

interface HoverPreviewState {
  group: GroupedDevCard;
  rect: DOMRect;
}

export const DevCardsTray: React.FC<DevCardsTrayProps> = React.memo(
  ({ gameState, self, canPlayDevPhase, onPlayDev }) => {
    const [hovered, setHovered] = useState<HoverPreviewState | null>(null);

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

    const previewPos = (() => {
      if (!hovered || typeof window === 'undefined') return null;
      const previewWidth = 200;
      const previewHeight = 355;
      const left = Math.max(
        12,
        Math.min(hovered.rect.left - previewWidth - 16, window.innerWidth - previewWidth - 12),
      );
      const top = Math.max(
        12,
        Math.min(hovered.rect.top - 80, window.innerHeight - previewHeight - 12),
      );
      return { left, top, width: previewWidth };
    })();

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
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--parchment)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <ScrollText size={13} color="var(--gold)" aria-hidden="true" />
            <span>Dev Cards ({self.devCards.length})</span>
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: anyPlayable ? '#fde047' : 'var(--text-muted)',
            }}
          >
            {anyPlayable ? 'Click highlighted card to play' : 'Hover to inspect'}
          </span>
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
                style={{ position: 'relative', flexShrink: 0, width: 78, height: 112 }}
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
                  onMouseEnter={(e) => {
                    setHovered({ group, rect: e.currentTarget.getBoundingClientRect() });
                  }}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={(e) => {
                    setHovered({ group, rect: e.currentTarget.getBoundingClientRect() });
                  }}
                  onBlur={() => setHovered(null)}
                  whileHover={{ y: -5 }}
                  whileTap={playable ? { y: -1 } : undefined}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className={playable ? 'dev-card-playable' : undefined}
                  style={{
                    position: 'relative',
                    width: 78,
                    height: 112,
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
                        fontSize: 9,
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
                        fontSize: 9,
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
                        fontSize: 8.5,
                        fontWeight: 800,
                        padding: '1.5px 5px',
                        borderRadius: 4,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.6)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                      }}
                    >
                      <Star size={8} fill="#fde047" color="#fde047" aria-hidden="true" />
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
                        minWidth: 20,
                        height: 18,
                        padding: '0 5px',
                        borderRadius: 999,
                        background: 'rgba(15, 11, 8, 0.92)',
                        border: `1.5px solid ${meta.accent}`,
                        color: '#fef08a',
                        fontSize: 10.5,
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
                        fontSize: 10.5,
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

        {typeof document !== 'undefined' &&
          createPortal(
            <AnimatePresence>
              {hovered && previewPos && (
                <motion.div
                  key={hovered.group.key}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 6 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  style={{
                    position: 'fixed',
                    left: previewPos.left,
                    top: previewPos.top,
                    width: previewPos.width,
                    zIndex: 9100,
                    pointerEvents: 'none',
                    padding: 10,
                    borderRadius: 12,
                    background: '#19120c',
                    border: `2px solid ${DEV_CARD_META[hovered.group.card.type].accent}`,
                    boxShadow: '0 18px 42px rgba(0,0,0,0.78)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      position: 'relative',
                      width: 172,
                      height: 232,
                      borderRadius: 8,
                      overflow: 'hidden',
                      border: '1px solid rgba(255,255,255,0.2)',
                      boxShadow: '0 8px 20px rgba(0,0,0,0.6)',
                    }}
                  >
                    <img
                      src={assetManager.getUrl(getDevCardAssetKey(hovered.group.card))}
                      alt={getDevCardLabel(hovered.group.card)}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    {hovered.group.count > 1 && (
                      <span
                        style={{
                          position: 'absolute',
                          top: 8,
                          right: 8,
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: 'rgba(12,9,7,0.92)',
                          border: `1.5px solid ${DEV_CARD_META[hovered.group.card.type].accent}`,
                          color: '#fde047',
                          fontSize: 12,
                          fontWeight: 900,
                        }}
                      >
                        ×{hovered.group.count} held
                      </span>
                    )}
                  </div>

                  <div style={{ width: '100%', textAlign: 'center' }}>
                    <div
                      style={{
                        fontSize: 14.5,
                        fontWeight: 800,
                        color: 'var(--parchment)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                      }}
                    >
                      <DevCardIcon
                        type={hovered.group.card.type}
                        size={14}
                        color={DEV_CARD_META[hovered.group.card.type].accent}
                      />
                      <span>{getDevCardLabel(hovered.group.card)}</span>
                    </div>
                    <p
                      style={{
                        margin: '4px 0 6px',
                        fontSize: 11.5,
                        lineHeight: 1.35,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {getDevCardDescription(hovered.group.card.type)}
                    </p>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        padding: '4px 8px',
                        borderRadius: 6,
                        background: hovered.group.playable
                          ? 'rgba(250, 204, 21, 0.2)'
                          : hovered.group.card.type === 'vp'
                            ? 'rgba(250, 204, 21, 0.14)'
                            : hovered.group.isNew
                              ? 'rgba(153, 27, 27, 0.38)'
                              : 'rgba(255,255,255,0.08)',
                        color: hovered.group.playable
                          ? '#fde047'
                          : hovered.group.card.type === 'vp'
                            ? '#fef08a'
                            : hovered.group.isNew
                              ? '#fecaca'
                              : '#cbd5e1',
                        border: `1px solid ${
                          hovered.group.playable
                            ? 'rgba(250, 204, 21, 0.55)'
                            : 'rgba(255,255,255,0.12)'
                        }`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        width: '100%',
                      }}
                    >
                      {hovered.group.card.type === 'vp' ? (
                        <>
                          <Crown size={12} aria-hidden="true" />
                          <span>Passive Victory Point</span>
                        </>
                      ) : hovered.group.isNew ? (
                        <>
                          <Clock size={12} aria-hidden="true" />
                          <span>Playable next turn</span>
                        </>
                      ) : hovered.group.playable ? (
                        <>
                          <Sparkles size={12} aria-hidden="true" />
                          <span>Click to play now</span>
                        </>
                      ) : self.playedDevThisTurn ? (
                        <>
                          <Lock size={12} aria-hidden="true" />
                          <span>1 dev card per turn limit</span>
                        </>
                      ) : (
                        <>
                          <Lock size={12} aria-hidden="true" />
                          <span>Wait for your turn</span>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>,
            document.body,
          )}
      </div>
    );
  },
);
