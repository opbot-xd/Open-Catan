import React, { useMemo, useState } from 'react';
import {
  getMaritimeRates,
  hasResources,
  RESOURCES,
  type ClientGameState,
  type Resource,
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

export const TradePanel: React.FC<TradePanelProps> = ({ gameState, selfId }) => {
  const self = gameState.self;
  const [give, setGive] = useState<ResourceCounts>({ ...EMPTY_COUNTS });
  const [get, setGet] = useState<ResourceCounts>({ ...EMPTY_COUNTS });
  const [targetId, setTargetId] = useState<string>('all');
  const [marGive, setMarGive] = useState<Resource>('lumber');
  const [marGet, setMarGet] = useState<Resource>('ore');

  const activeId =
    gameState.phase === 'sbp'
      ? gameState.sbpQueue[gameState.sbpIndex]
      : gameState.turnOrder[gameState.turnIndex];

  const isMyMain = gameState.phase === 'main' && activeId === selfId;
  const isMySbpMaritime =
    gameState.phase === 'sbp' && activeId === selfId && gameState.settings.sbpAllowMaritime;
  const canMaritime = isMyMain || isMySbpMaritime;

  const rates = useMemo(() => {
    if (!self) return { lumber: 4, brick: 4, wool: 4, grain: 4, ore: 4 } as Record<Resource, number>;
    const synthPlayers: Record<string, any> = { [selfId]: self };
    return getMaritimeRates({ ...gameState, players: synthPlayers } as any, selfId);
  }, [gameState, self, selfId]);

  if (!self) return null;

  const giveSum = RESOURCES.reduce((s, r) => s + give[r], 0);
  const getSum = RESOURCES.reduce((s, r) => s + get[r], 0);
  const canSendOffer =
    isMyMain &&
    giveSum >= 1 &&
    getSum >= 1 &&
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Incoming Offers */}
      {incomingOffers.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: '#fde047' }}>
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
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700 }}>
                  {fromP?.name ?? 'Player'} offers:{' '}
                  <span style={{ color: '#4ade80' }}>{formatBundle(o.give)}</span>
                </div>
                <div>
                  Wants: <span style={{ color: '#fca5a5', fontWeight: 600 }}>{formatBundle(o.get)}</span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-success"
                    disabled={!canAfford}
                    style={{ padding: '6px 14px', fontSize: 12.5 }}
                    onClick={() => wsClient.sendAction({ type: 'acceptTrade', offerId: o.id })}
                  >
                    Accept
                  </button>
                  <button
                    className="btn btn-danger"
                    style={{ padding: '6px 14px', fontSize: 12.5 }}
                    onClick={() => wsClient.sendAction({ type: 'declineTrade', offerId: o.id })}
                  >
                    Decline
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '6px 10px', fontSize: 12.5 }}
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
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--parchment)' }}>
            Your Active Offers
          </div>
          {myOffers.map((o) => (
            <div
              key={o.id}
              style={{
                padding: 10,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.3)',
                border: '1px solid rgba(255,255,255,0.12)',
                fontSize: 13,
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
                  <div style={{ fontSize: 12, color: '#4ade80', marginTop: 2 }}>
                    👍 {o.interestedBy.map((id) => gameState.players[id]?.name).join(', ')}
                  </div>
                )}
              </div>
              <button
                className="btn btn-danger"
                style={{ padding: '6px 12px', fontSize: 12 }}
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
          padding: 12,
          borderRadius: 10,
          background: 'rgba(0,0,0,0.25)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--parchment)' }}>
          Propose Player Trade
        </div>
        {!isMyMain && (
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.35 }}>
            {gameState.phase === 'sbp'
              ? 'Player trading is disabled during Special Building Phase — use Bank / Harbor Trade below.'
              : 'Only the active player in their main phase can propose trades.'}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, color: '#fca5a5' }}>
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
                    padding: '4px 6px',
                    marginBottom: 5,
                    borderRadius: 7,
                    background: val > 0 ? 'rgba(234, 179, 8, 0.12)' : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <img
                      src={assetManager.getUrl(`card_${r}`)}
                      alt={r}
                      style={{ width: 18, height: 25, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
                    />
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {RESOURCE_LABEL[r]}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn"
                      style={{ width: 30, height: 28, padding: 0, fontSize: 16, fontWeight: 800 }}
                      onClick={() => setGive((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                    >
                      −
                    </button>
                    <span
                      style={{
                        minWidth: 22,
                        textAlign: 'center',
                        fontSize: 14,
                        fontWeight: 800,
                        color: val > 0 ? '#fde047' : 'var(--text-main)',
                      }}
                    >
                      {val}
                    </span>
                    <button
                      className="btn"
                      style={{ width: 30, height: 28, padding: 0, fontSize: 16, fontWeight: 800 }}
                      disabled={val >= self.resources[r]}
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
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, color: '#86efac' }}>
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
                    padding: '4px 6px',
                    marginBottom: 5,
                    borderRadius: 7,
                    background: val > 0 ? 'rgba(234, 179, 8, 0.12)' : 'rgba(255,255,255,0.03)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <img
                      src={assetManager.getUrl(`card_${r}`)}
                      alt={r}
                      style={{ width: 18, height: 25, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
                    />
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {RESOURCE_LABEL[r]}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      className="btn"
                      style={{ width: 30, height: 28, padding: 0, fontSize: 16, fontWeight: 800 }}
                      onClick={() => setGet((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                    >
                      −
                    </button>
                    <span
                      style={{
                        minWidth: 22,
                        textAlign: 'center',
                        fontSize: 14,
                        fontWeight: 800,
                        color: val > 0 ? '#fde047' : 'var(--text-main)',
                      }}
                    >
                      {val}
                    </span>
                    <button
                      className="btn"
                      style={{ width: 30, height: 28, padding: 0, fontSize: 16, fontWeight: 800 }}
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

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            className="input"
            style={{ flex: 1, fontSize: 13, padding: '8px 10px' }}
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
            style={{ fontSize: 13.5, padding: '8px 18px' }}
          >
            Send
          </button>
        </div>
      </div>

      {/* Maritime Trade */}
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'rgba(0,0,0,0.25)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--parchment)' }}>
          Maritime / Harbor Trade
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {RESOURCES.map((r) => (
            <span
              key={r}
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '3px 9px',
                borderRadius: 999,
                background: rates[r] < 4 ? 'rgba(234, 179, 8, 0.2)' : 'rgba(255,255,255,0.08)',
                border: `1px solid ${rates[r] < 4 ? '#eab308' : 'rgba(255,255,255,0.1)'}`,
              }}
            >
              {RESOURCE_LABEL[r]}: {rates[r]}:1
            </span>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <select
            className="input"
            style={{ flex: 1, fontSize: 13, padding: '7px 8px' }}
            value={marGive}
            onChange={(e) => setMarGive(e.target.value as Resource)}
          >
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                Give {rates[r]} {RESOURCE_LABEL[r]}
              </option>
            ))}
          </select>
          <span>→</span>
          <select
            className="input"
            style={{ flex: 1, fontSize: 13, padding: '7px 8px' }}
            value={marGet}
            onChange={(e) => setMarGet(e.target.value as Resource)}
          >
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                1 {RESOURCE_LABEL[r]} ({gameState.bank[r]})
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn btn-primary"
          style={{ padding: '8px 12px', fontSize: 13.5 }}
          disabled={
            !canMaritime ||
            marGive === marGet ||
            self.resources[marGive] < rates[marGive] ||
            gameState.bank[marGet] < 1
          }
          onClick={() =>
            wsClient.sendAction({
              type: 'maritimeTrade',
              giveResource: marGive,
              giveAmount: rates[marGive],
              getResource: marGet,
            })
          }
        >
          Trade {rates[marGive]} {RESOURCE_LABEL[marGive]} → 1 {RESOURCE_LABEL[marGet]}
        </button>
      </div>
    </div>
  );
};
