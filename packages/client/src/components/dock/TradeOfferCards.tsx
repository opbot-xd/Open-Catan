import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowLeftRight, Check, Globe, Lock, X } from 'lucide-react';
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
                  aria-label="Insufficient resource"
                  style={{
                    position: 'absolute',
                    top: 1,
                    right: 1,
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    background: '#dc2626',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AlertCircle size={9} strokeWidth={2.75} aria-hidden="true" />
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
            borderRadius: 4,
            background: 'rgba(255,255,255,0.1)',
            fontSize: 12.5,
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
        <div style={{ fontWeight: 800, fontSize: 16.5, color: '#fde047' }}>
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
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 24 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                style={{
                  padding: 11,
                  borderRadius: 10,
                  background:
                    'linear-gradient(180deg, rgba(234, 179, 8, 0.14) 0%, rgba(28, 20, 12, 0.78) 100%)',
                  border: '1.5px solid rgba(250, 204, 21, 0.55)',
                  boxShadow: '0 8px 20px rgba(0,0,0,0.45)',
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
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 15.5 }}>
                    {fromP && <PlayerColorDot color={fromP.color} size={10} />}
                    <span>{fromP?.name ?? 'Player'} offers</span>
                  </span>
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 800,
                      padding: '2px 7px',
                      borderRadius: 4,
                      background: isPrivate ? 'rgba(180, 83, 9, 0.26)' : 'rgba(255,255,255,0.08)',
                      border: `1px solid ${isPrivate ? 'rgba(217, 119, 6, 0.55)' : 'rgba(255,255,255,0.16)'}`,
                      color: isPrivate ? '#fde68a' : 'var(--text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    {isPrivate ? (
                      <Lock size={10} aria-hidden="true" />
                    ) : (
                      <Globe size={10} aria-hidden="true" />
                    )}
                    <span>{isPrivate ? 'Private to You' : 'To Everyone'}</span>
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
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#86efac', letterSpacing: 0.4 }}>
                      YOU RECEIVE
                    </span>
                    <MiniCardFan bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={16} color="#fde047" aria-hidden="true" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#fca5a5', letterSpacing: 0.4 }}>
                      YOU GIVE
                    </span>
                    <MiniCardFan bundle={o.get} handCheck={self.resources} />
                  </div>
                </div>

                {(o.interestedBy.length > 0 || o.declinedBy.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, fontSize: 13 }}>
                    {o.interestedBy.map((id) => (
                      <span
                        key={`int-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          background: 'rgba(245, 158, 11, 0.18)',
                          border: '1px solid rgba(251, 191, 36, 0.45)',
                          color: '#fde68a',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <span aria-hidden="true">🤡</span>
                        <span>{gameState.players[id]?.name ?? 'Player'}</span>
                      </span>
                    ))}
                    {o.declinedBy.map((id) => (
                      <span
                        key={`dec-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          background: 'rgba(239, 68, 68, 0.14)',
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          color: '#fca5a5',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <X size={10} aria-hidden="true" />
                        <span>{gameState.players[id]?.name ?? 'Player'}</span>
                      </span>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-success"
                    disabled={!canAfford}
                    style={{ flex: 1, padding: '7px 14px', fontSize: 15 }}
                    onClick={() => wsClient.sendAction({ type: 'acceptTrade', offerId: o.id })}
                  >
                    <Check size={15} strokeWidth={2.75} aria-hidden="true" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ padding: '7px 14px', fontSize: 15 }}
                    onClick={() => wsClient.sendAction({ type: 'declineTrade', offerId: o.id })}
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '7px 12px', fontSize: 16, lineHeight: 1 }}
                    disabled={isInterested}
                    aria-label={isInterested ? 'Clown reaction sent' : 'React with clown emoji'}
                    onClick={() => wsClient.sendAction({ type: 'markTradeInterested', offerId: o.id })}
                  >
                    <span aria-hidden="true">🤡</span>
                    {isInterested && <span style={{ fontSize: 14 }}>Sent</span>}
                  </button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    )}

    {myOffers.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        <div style={{ fontWeight: 800, fontSize: 16.5, color: 'var(--parchment)' }}>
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
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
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
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                    To: <strong style={{ color: 'var(--parchment)' }}>{targetLabel}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ padding: '4px 10px', fontSize: 13.5 }}
                    onClick={() => wsClient.sendAction({ type: 'cancelTrade', offerId: o.id })}
                  >
                    Cancel
                  </button>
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
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#fca5a5' }}>GIVE</span>
                    <MiniCardFan bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={15} color="#fde047" aria-hidden="true" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#86efac' }}>GET</span>
                    <MiniCardFan bundle={o.get} />
                  </div>
                </div>

                {(o.interestedBy.length > 0 || o.declinedBy.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, fontSize: 13 }}>
                    {o.interestedBy.map((id) => (
                      <span
                        key={`int-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          background: 'rgba(245, 158, 11, 0.18)',
                          border: '1px solid rgba(251, 191, 36, 0.45)',
                          color: '#fde68a',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <span aria-hidden="true">🤡</span>
                        <span>{gameState.players[id]?.name ?? 'Player'}</span>
                      </span>
                    ))}
                    {o.declinedBy.map((id) => (
                      <span
                        key={`dec-${id}`}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          background: 'rgba(239, 68, 68, 0.16)',
                          border: '1px solid rgba(248, 113, 113, 0.35)',
                          color: '#fca5a5',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <X size={10} aria-hidden="true" />
                        <span>{gameState.players[id]?.name ?? 'Player'}</span>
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
