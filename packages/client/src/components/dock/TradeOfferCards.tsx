import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftRight } from 'lucide-react';
import {
  hasResources,
  RESOURCES,
  type ClientGameState,
  type PlayerState,
  type Resource,
  type ResourceCounts,
  type TradeOffer,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

function expandBundle(b: Partial<ResourceCounts>): Resource[] {
  const cards: Resource[] = [];
  for (const r of RESOURCES) {
    const qty = b[r] ?? 0;
    for (let i = 0; i < qty; i++) cards.push(r);
  }
  return cards;
}

const MiniCardFan: React.FC<{
  bundle: Partial<ResourceCounts>;
  handCheck?: ResourceCounts;
}> = ({ bundle, handCheck }) => {
  const cards = expandBundle(bundle);
  const shown = cards.slice(0, 6);
  const overflow = cards.length - shown.length;

  // Track cumulative needed per resource to highlight shortage accurately
  const seen: Partial<Record<Resource, number>> = {};

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      <div
        style={{
          position: 'relative',
          height: 46,
          width: shown.length > 0 ? 32 + (shown.length - 1) * 15 : 0,
        }}
      >
        {shown.map((r, idx) => {
          seen[r] = (seen[r] ?? 0) + 1;
          const lacking = handCheck ? (handCheck[r] ?? 0) < (seen[r] ?? 0) : false;
          const angle = shown.length === 1 ? 0 : -10 + (20 / (shown.length - 1)) * idx;
          return (
            <div
              key={`${r}-${idx}`}
              style={{
                position: 'absolute',
                left: idx * 15,
                top: 2,
                width: 32,
                height: 44,
                borderRadius: 5,
                overflow: 'hidden',
                border: lacking
                  ? '1.5px solid #ef4444'
                  : `1.5px solid ${RESOURCE_COLOR[r]}`,
                transform: `rotate(${angle}deg)`,
                boxShadow: '0 3px 8px rgba(0,0,0,0.55)',
              }}
              title={`${RESOURCE_LABEL[r]}${lacking ? ' (missing)' : ''}`}
            >
              <img
                src={assetManager.getUrl(`card_${r}`)}
                alt={RESOURCE_LABEL[r]}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  display: 'block',
                  filter: lacking ? 'grayscale(0.55) brightness(0.7)' : undefined,
                }}
              />
              {lacking && (
                <span
                  style={{
                    position: 'absolute',
                    top: 1,
                    right: 1,
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: '#dc2626',
                    color: '#fff',
                    fontSize: 8,
                    fontWeight: 900,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  !
                </span>
              )}
            </div>
          );
        })}
      </div>
      {overflow > 0 && (
        <span
          style={{
            padding: '1px 6px',
            borderRadius: 999,
            background: 'rgba(255,255,255,0.1)',
            fontSize: 10.5,
            fontWeight: 800,
            color: 'var(--parchment)',
          }}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
};

interface TradeOfferCardsProps {
  gameState: ClientGameState;
  self: PlayerState;
  selfId: string;
  incomingOffers: TradeOffer[];
  myOffers: TradeOffer[];
}

export const TradeOfferCards: React.FC<TradeOfferCardsProps> = ({
  gameState,
  self,
  selfId,
  incomingOffers,
  myOffers,
}) => (
  <>
    {incomingOffers.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontWeight: 800, fontSize: 14.5, color: '#fde047' }}>
          Incoming Trade Offers
        </div>
        <AnimatePresence mode="popLayout">
          {incomingOffers.map((o) => {
            const fromP = gameState.players[o.fromPlayerId];
            const canAfford = hasResources(self.resources, o.get);
            const isInterested = o.interestedBy.includes(selfId);
            const isPrivate = !!o.toPlayerIds;
            return (
              <motion.div
                key={o.id}
                layout
                initial={{ opacity: 0, y: -14, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, x: 30 }}
                transition={{ type: 'spring', stiffness: 360, damping: 24 }}
                style={{
                  padding: 11,
                  borderRadius: 11,
                  background:
                    'linear-gradient(180deg, rgba(234, 179, 8, 0.16) 0%, rgba(28, 20, 12, 0.72) 100%)',
                  border: '1.5px solid rgba(250, 204, 21, 0.58)',
                  boxShadow: '0 8px 22px rgba(0,0,0,0.45), 0 0 18px rgba(234, 179, 8, 0.18)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13.5 }}>
                    {fromP && <PlayerColorDot color={fromP.color} size={10} />}
                    <span>{fromP?.name ?? 'Player'} offers</span>
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: isPrivate ? 'rgba(168, 85, 247, 0.25)' : 'rgba(255,255,255,0.08)',
                      border: `1px solid ${isPrivate ? 'rgba(192, 132, 252, 0.5)' : 'rgba(255,255,255,0.16)'}`,
                      color: isPrivate ? '#e9d5ff' : 'var(--text-muted)',
                    }}
                  >
                    {isPrivate ? '🔒 Private to You' : '🌐 To Everyone'}
                  </span>
                </div>

                {/* Visual Card Exchange Preview */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto 1fr',
                    gap: 8,
                    alignItems: 'center',
                    padding: '7px 9px',
                    borderRadius: 8,
                    background: 'rgba(0,0,0,0.32)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 10, fontWeight: 800, color: '#86efac', letterSpacing: 0.4 }}>
                      YOU RECEIVE
                    </span>
                    <MiniCardFan bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={16} color="#fde047" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 10, fontWeight: 800, color: '#fca5a5', letterSpacing: 0.4 }}>
                      YOU GIVE
                    </span>
                    <MiniCardFan bundle={o.get} handCheck={self.resources} />
                  </div>
                </div>

                {(o.interestedBy.length > 0 || o.declinedBy.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, fontSize: 11 }}>
                    {o.interestedBy.map((id) => (
                      <span
                        key={`int-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: 'rgba(34, 197, 94, 0.18)',
                          border: '1px solid rgba(74, 222, 128, 0.45)',
                          color: '#86efac',
                          fontWeight: 700,
                        }}
                      >
                        👍 {gameState.players[id]?.name ?? 'Player'}
                      </span>
                    ))}
                    {o.declinedBy.map((id) => (
                      <span
                        key={`dec-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: 'rgba(239, 68, 68, 0.14)',
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          color: '#fca5a5',
                          fontWeight: 700,
                        }}
                      >
                        ✕ {gameState.players[id]?.name ?? 'Player'}
                      </span>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                  <motion.button
                    type="button"
                    whileHover={canAfford ? { scale: 1.03 } : undefined}
                    whileTap={canAfford ? { scale: 0.96 } : undefined}
                    className={`btn btn-success ${canAfford ? 'trade-sheen-btn' : ''}`}
                    disabled={!canAfford}
                    style={{ flex: 1, padding: '7px 14px', fontSize: 13 }}
                    onClick={() => wsClient.sendAction({ type: 'acceptTrade', offerId: o.id })}
                  >
                    ✓ Accept
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    className="btn btn-danger"
                    style={{ padding: '7px 14px', fontSize: 13 }}
                    onClick={() => wsClient.sendAction({ type: 'declineTrade', offerId: o.id })}
                  >
                    Decline
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    className="btn"
                    style={{ padding: '7px 12px', fontSize: 13 }}
                    disabled={isInterested}
                    onClick={() => wsClient.sendAction({ type: 'markTradeInterested', offerId: o.id })}
                  >
                    {isInterested ? '👍 Sent' : '👍'}
                  </motion.button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    )}

    {myOffers.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--parchment)' }}>
          Your Active Offers
        </div>
        <AnimatePresence mode="popLayout">
          {myOffers.map((o) => {
            const targetLabel = o.toPlayerIds
              ? o.toPlayerIds.map((id) => gameState.players[id]?.name ?? 'Player').join(', ')
              : 'Everyone';
            return (
              <motion.div
                key={o.id}
                layout
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, x: -24 }}
                transition={{ type: 'spring', stiffness: 360, damping: 25 }}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'rgba(0,0,0,0.34)',
                  border: '1px solid rgba(212, 168, 92, 0.28)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                    To: <strong style={{ color: 'var(--parchment)' }}>{targetLabel}</strong>
                  </span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    className="btn btn-danger"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={() => wsClient.sendAction({ type: 'cancelTrade', offerId: o.id })}
                  >
                    Cancel
                  </motion.button>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto 1fr',
                    gap: 8,
                    alignItems: 'center',
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: 'rgba(0,0,0,0.28)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 9.5, fontWeight: 800, color: '#fca5a5' }}>GIVE</span>
                    <MiniCardFan bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={15} color="#fde047" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 9.5, fontWeight: 800, color: '#86efac' }}>GET</span>
                    <MiniCardFan bundle={o.get} />
                  </div>
                </div>

                {(o.interestedBy.length > 0 || o.declinedBy.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, fontSize: 11 }}>
                    {o.interestedBy.map((id) => (
                      <motion.span
                        key={`int-${id}`}
                        initial={{ scale: 0.7 }}
                        animate={{ scale: [1.18, 1] }}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: 'rgba(34, 197, 94, 0.2)',
                          border: '1px solid rgba(74, 222, 128, 0.5)',
                          color: '#86efac',
                          fontWeight: 700,
                        }}
                      >
                        👍 {gameState.players[id]?.name ?? 'Player'}
                      </motion.span>
                    ))}
                    {o.declinedBy.map((id) => (
                      <span
                        key={`dec-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: 'rgba(239, 68, 68, 0.16)',
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          color: '#fca5a5',
                          fontWeight: 700,
                        }}
                      >
                        ✕ {gameState.players[id]?.name ?? 'Player'}
                      </span>
                    ))}
                  </div>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    )}
  </>
);
