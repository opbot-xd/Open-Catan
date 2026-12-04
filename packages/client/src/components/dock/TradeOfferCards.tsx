import React from 'react';
import {
  hasResources,
  RESOURCES,
  type ClientGameState,
  type PlayerState,
  type ResourceCounts,
  type TradeOffer,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

function formatBundle(b: Partial<ResourceCounts>): string {
  return RESOURCES.filter((r) => (b[r] ?? 0) > 0)
    .map((r) => `${b[r]} ${RESOURCE_LABEL[r]}`)
    .join(', ');
}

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
        <div style={{ fontWeight: 700, fontSize: 15, color: '#fde047' }}>
          Incoming Trade Offers
        </div>
        {incomingOffers.map((o) => {
          const fromP = gameState.players[o.fromPlayerId];
          const canAfford = hasResources(self.resources, o.get);
          const isInterested = o.interestedBy.includes(selfId);
          return (
            <div
              key={o.id}
              style={{
                padding: 12,
                borderRadius: 10,
                background: 'rgba(234, 179, 8, 0.1)',
                border: '1px solid rgba(234, 179, 8, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 14,
              }}
            >
              <div style={{ fontWeight: 700 }}>
                {fromP?.name ?? 'Player'} offers:{' '}
                <span style={{ color: '#4ade80' }}>{formatBundle(o.give)}</span>
              </div>
              <div>
                Wants: <span style={{ color: '#fca5a5', fontWeight: 600 }}>{formatBundle(o.get)}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-success"
                  disabled={!canAfford}
                  style={{ padding: '7px 16px', fontSize: 13 }}
                  onClick={() => wsClient.sendAction({ type: 'acceptTrade', offerId: o.id })}
                >
                  Accept
                </button>
                <button
                  className="btn btn-danger"
                  style={{ padding: '7px 16px', fontSize: 13 }}
                  onClick={() => wsClient.sendAction({ type: 'declineTrade', offerId: o.id })}
                >
                  Decline
                </button>
                <button
                  className="btn"
                  style={{ padding: '7px 12px', fontSize: 13 }}
                  disabled={isInterested}
                  onClick={() => wsClient.sendAction({ type: 'markTradeInterested', offerId: o.id })}
                >
                  {isInterested ? '👍 Sent' : '👍'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    )}

    {myOffers.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--parchment)' }}>
          Your Active Offers
        </div>
        {myOffers.map((o) => (
          <div
            key={o.id}
            style={{
              padding: 12,
              borderRadius: 8,
              background: 'rgba(0,0,0,0.3)',
              border: '1px solid rgba(255,255,255,0.12)',
              fontSize: 13.5,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div>
              <div>
                Give <strong>{formatBundle(o.give)}</strong> → Get{' '}
                <strong>{formatBundle(o.get)}</strong>
              </div>
              {o.interestedBy.length > 0 && (
                <div style={{ fontSize: 12.5, color: '#4ade80', marginTop: 2 }}>
                  👍 {o.interestedBy.map((id) => gameState.players[id]?.name).join(', ')}
                </div>
              )}
            </div>
            <button
              className="btn btn-danger"
              style={{ padding: '7px 12px', fontSize: 12.5 }}
              onClick={() => wsClient.sendAction({ type: 'cancelTrade', offerId: o.id })}
            >
              Cancel
            </button>
          </div>
        ))}
      </div>
    )}
  </>
);
