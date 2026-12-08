import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, ArrowLeftRight, Check, Globe, Lock, X } from 'lucide-react';
import {
  hasResources,
  RESOURCES,
  type ClientGameState,
  type PlayerState,
  type ResourceCounts,
  type TradeOffer,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

const TradeBundleText: React.FC<{
  bundle: Partial<ResourceCounts>;
  handCheck?: ResourceCounts;
}> = ({ bundle, handCheck }) => {
  const entries = RESOURCES.filter((r) => (bundle[r] ?? 0) > 0).map((r) => ({
    resource: r,
    count: bundle[r] ?? 0,
  }));

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
      {entries.map(({ resource, count }) => {
        const owned = handCheck ? (handCheck[resource] ?? 0) : null;
        const lacking = owned !== null && owned < count;
        return (
          <span
            key={resource}
            title={
              lacking
                ? `Need ${count} ${RESOURCE_LABEL[resource]} (you have ${owned})`
                : `${count} ${RESOURCE_LABEL[resource]}`
            }
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '3px 8px',
              borderRadius: 6,
              background: lacking ? 'rgba(220, 38, 38, 0.2)' : 'rgba(255, 255, 255, 0.08)',
              border: lacking
                ? '1.5px solid #ef4444'
                : `1.5px solid ${RESOURCE_COLOR[resource]}`,
              color: lacking ? '#fca5a5' : 'var(--parchment)',
              fontSize: 13.5,
              fontWeight: 800,
              lineHeight: 1.25,
              whiteSpace: 'nowrap',
            }}
          >
            <span>
              {count} {RESOURCE_LABEL[resource]}
            </span>
            {lacking && (
              <AlertCircle size={12} strokeWidth={2.5} aria-label="Insufficient resource" />
            )}
          </span>
        );
      })}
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

                {/* Text Exchange Preview */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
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
                    <TradeBundleText bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={16} color="#fde047" aria-hidden="true" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#fca5a5', letterSpacing: 0.4 }}>
                      YOU GIVE
                    </span>
                    <TradeBundleText bundle={o.get} handCheck={self.resources} />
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
                    gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
                    gap: 8,
                    alignItems: 'center',
                    padding: '6px 8px',
                    borderRadius: 8,
                    background: 'rgba(0,0,0,0.28)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#fca5a5' }}>GIVE</span>
                    <TradeBundleText bundle={o.give} />
                  </div>
                  <ArrowLeftRight size={15} color="#fde047" aria-hidden="true" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 800, color: '#86efac' }}>GET</span>
                    <TradeBundleText bundle={o.get} />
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
