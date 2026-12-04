import React, { useState } from 'react';
import {
  hasResources,
  RESOURCES,
  type ClientGameState,
  type ResourceCounts,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { COLOR_HEX } from '../board/CatanBoard.js';

interface TradePanelProps {
  gameState: ClientGameState;
  selfId: string;
}

const EMPTY_COUNTS: ResourceCounts = {
  lumber: 0,
  brick: 0,
  wool: 0,
  grain: 0,
  ore: 0,
};

export const TradePanel: React.FC<TradePanelProps> = React.memo(({ gameState, selfId }) => {
  const self = gameState.self;
  const [give, setGive] = useState<ResourceCounts>({ ...EMPTY_COUNTS });
  const [get, setGet] = useState<ResourceCounts>({ ...EMPTY_COUNTS });
  const [targetId, setTargetId] = useState<string>('all');

  const activeId =
    gameState.phase === 'sbp'
      ? gameState.sbpQueue[gameState.sbpIndex]
      : gameState.turnOrder[gameState.turnIndex];

  const isMyMain = gameState.phase === 'main' && activeId === selfId;

  if (!self) return null;

  const giveSum = RESOURCES.reduce((s, r) => s + give[r], 0);
  const getSum = RESOURCES.reduce((s, r) => s + get[r], 0);
  const hasSameResourceOverlap = RESOURCES.some((r) => give[r] > 0 && get[r] > 0);
  const canSendOffer =
    isMyMain &&
    giveSum >= 1 &&
    getSum >= 1 &&
    !hasSameResourceOverlap &&
    hasResources(self.resources, give);

  const sendOffer = () => {
    if (!canSendOffer) return;
    wsClient.sendAction({
      type: 'offerTrade',
      toPlayerIds: targetId === 'all' ? null : [targetId],
      give,
      get,
    });
    setGive({ ...EMPTY_COUNTS });
    setGet({ ...EMPTY_COUNTS });
  };

  const incomingOffers = gameState.tradeOffers.filter(
    (o) =>
      o.fromPlayerId !== selfId &&
      (!o.toPlayerIds || o.toPlayerIds.includes(selfId)) &&
      !o.declinedBy.includes(selfId),
  );
  const myOffers = gameState.tradeOffers.filter((o) => o.fromPlayerId === selfId);

  const formatBundle = (b: Partial<ResourceCounts>) =>
    RESOURCES.filter((r) => (b[r] ?? 0) > 0)
      .map((r) => `${b[r]} ${RESOURCE_LABEL[r]}`)
      .join(', ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Incoming Offers */}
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

      {/* Outgoing Offers */}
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

      {/* Propose Player Trade */}
      <div
        style={{
          padding: 14,
          borderRadius: 10,
          background: 'rgba(0,0,0,0.25)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15.5, color: 'var(--parchment)' }}>
          Propose Player Trade
        </div>
        {!isMyMain && (
          <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.4 }}>
            {gameState.phase === 'sbp'
              ? 'Player trading is disabled during Special Building Phase — use the Bank tab for Bank / Harbor trades.'
              : 'Only the active player in their main phase can propose trades.'}
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 14,
            opacity: isMyMain ? 1 : 0.45,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: '#fca5a5' }}>
              You Give
            </div>
            {RESOURCES.map((r) => {
              const val = give[r];
              return (
                <div
                  key={r}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '5px 7px',
                    marginBottom: 6,
                    borderRadius: 8,
                    background: val > 0 ? 'rgba(234, 179, 8, 0.14)' : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                    <img
                      src={assetManager.getUrl(`card_${r}`)}
                      alt={RESOURCE_LABEL[r]}
                      style={{ width: 20, height: 28, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
                    />
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {RESOURCE_LABEL[r]}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn"
                      style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
                      disabled={!isMyMain || val <= 0}
                      onClick={() => setGive((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                    >
                      −
                    </button>
                    <span
                      style={{
                        minWidth: 22,
                        textAlign: 'center',
                        fontSize: 14.5,
                        fontWeight: 800,
                        color: val > 0 ? '#fde047' : 'var(--text-main)',
                      }}
                    >
                      {val}
                    </span>
                    <button
                      className="btn"
                      style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
                      disabled={!isMyMain || val >= self.resources[r] || get[r] > 0}
                      title={get[r] > 0 ? 'Cannot offer and request the same resource' : undefined}
                      onClick={() => setGive((g) => ({ ...g, [r]: g[r] + 1 }))}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: '#86efac' }}>
              You Want
            </div>
            {RESOURCES.map((r) => {
              const val = get[r];
              return (
                <div
                  key={r}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '5px 7px',
                    marginBottom: 6,
                    borderRadius: 8,
                    background: val > 0 ? 'rgba(234, 179, 8, 0.14)' : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                    <img
                      src={assetManager.getUrl(`card_${r}`)}
                      alt={RESOURCE_LABEL[r]}
                      style={{ width: 20, height: 28, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
                    />
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {RESOURCE_LABEL[r]}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn"
                      style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
                      disabled={!isMyMain || val <= 0}
                      onClick={() => setGet((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                    >
                      −
                    </button>
                    <span
                      style={{
                        minWidth: 22,
                        textAlign: 'center',
                        fontSize: 14.5,
                        fontWeight: 800,
                        color: val > 0 ? '#fde047' : 'var(--text-main)',
                      }}
                    >
                      {val}
                    </span>
                    <button
                      className="btn"
                      style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
                      disabled={!isMyMain || give[r] > 0}
                      title={give[r] > 0 ? 'Cannot offer and request the same resource' : undefined}
                      onClick={() => setGet((g) => ({ ...g, [r]: g[r] + 1 }))}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {isMyMain &&
          (hasSameResourceOverlap ? (
            <div style={{ fontSize: 12.5, color: '#fca5a5', lineHeight: 1.35 }}>
              You cannot trade the same resource on both sides.
            </div>
          ) : (giveSum > 0 && getSum === 0) || (getSum > 0 && giveSum === 0) ? (
            <div style={{ fontSize: 12.5, color: '#fca5a5', lineHeight: 1.35 }}>
              Select at least 1 card on both sides — free trades / gifting are not allowed.
            </div>
          ) : null)}

        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            opacity: isMyMain ? 1 : 0.45,
          }}
        >
          <select
            className="input"
            style={{ flex: 1, fontSize: 13.5, padding: '8px 10px' }}
            disabled={!isMyMain}
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            <option value="all">To: Everyone</option>
            {gameState.turnOrder
              .filter((id) => id !== selfId)
              .map((id) => {
                const p = gameState.players[id];
                return (
                  <option key={id} value={id}>
                    To: {p?.name} ({COLOR_HEX[p?.color ?? 'red'].pattern})
                  </option>
                );
              })}
          </select>
          <button
            className="btn btn-primary"
            disabled={!canSendOffer}
            onClick={sendOffer}
            style={{ fontSize: 14, padding: '9px 20px' }}
          >
            Send Offer
          </button>
        </div>
      </div>
    </div>
  );
});
