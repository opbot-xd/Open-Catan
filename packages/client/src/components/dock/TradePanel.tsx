import React, { useState } from 'react';
import {
  emptyResourceCounts,
  getActivePlayerId,
  getIncomingTradeOffers,
  hasResources,
  RESOURCES,
  type ClientGameState,
  type ResourceCounts,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { COLOR_HEX } from '../../utils/playerColors.js';
import { ResourceCounterList } from './ResourceCounterList.js';
import { TradeOfferCards } from './TradeOfferCards.js';

interface TradePanelProps {
  gameState: ClientGameState;
  selfId: string;
}

export const TradePanel: React.FC<TradePanelProps> = React.memo(({ gameState, selfId }) => {
  const self = gameState.self;
  const [give, setGive] = useState<ResourceCounts>(() => emptyResourceCounts());
  const [get, setGet] = useState<ResourceCounts>(() => emptyResourceCounts());
  const [targetId, setTargetId] = useState<string>('all');

  const activeId = getActivePlayerId(gameState);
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
    setGive(emptyResourceCounts());
    setGet(emptyResourceCounts());
  };

  const incomingOffers = getIncomingTradeOffers(gameState, selfId);
  const myOffers = gameState.tradeOffers.filter((o) => o.fromPlayerId === selfId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <TradeOfferCards
        gameState={gameState}
        self={self}
        selfId={selfId}
        incomingOffers={incomingOffers}
        myOffers={myOffers}
      />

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
          <ResourceCounterList
            title="You Give"
            titleColor="#fca5a5"
            counts={give}
            otherCounts={get}
            disabled={!isMyMain}
            maxForResource={(r) => self.resources[r]}
            onDecrement={(r) => setGive((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
            onIncrement={(r) => setGive((g) => ({ ...g, [r]: g[r] + 1 }))}
          />
          <ResourceCounterList
            title="You Want"
            titleColor="#86efac"
            counts={get}
            otherCounts={give}
            disabled={!isMyMain}
            onDecrement={(r) => setGet((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
            onIncrement={(r) => setGet((g) => ({ ...g, [r]: g[r] + 1 }))}
          />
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
