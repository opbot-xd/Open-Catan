import React, { useMemo, useState } from 'react';
import {
  getMaritimeRates,
  hasResources,
  RESOURCES,
  type ClientGameState,
  type Resource,
  type ResourceCounts,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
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
      .map((r) => `${b[r]} ${r}`)
      .join(', ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Incoming Offers */}
      {incomingOffers.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#fde047' }}>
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
                  padding: 10,
                  borderRadius: 10,
                  background: 'rgba(234, 179, 8, 0.1)',
                  border: '1px solid rgba(234, 179, 8, 0.45)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 700 }}>
                  {fromP?.name ?? 'Player'} offers:{' '}
                  <span style={{ color: '#4ade80' }}>{formatBundle(o.give)}</span>
                </div>
                <div>
                  Wants: <span style={{ color: '#fca5a5' }}>{formatBundle(o.get)}</span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-success"
                    disabled={!canAfford}
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => wsClient.sendAction({ type: 'acceptTrade', offerId: o.id })}
                  >
                    Accept
                  </button>
                  <button
                    className="btn btn-danger"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => wsClient.sendAction({ type: 'declineTrade', offerId: o.id })}
                  >
                    Decline
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    disabled={isInterested}
                    onClick={() => wsClient.sendAction({ type: 'markTradeInterested', offerId: o.id })}
                  >
                    {isInterested ? '👍 Sent' : '👍'}
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() =>
                      wsClient.send({
                        type: 'chat',
                        text: `Counter to ${fromP?.name ?? 'player'}: swap the offer? (${formatBundle(o.get)} ↔ ${formatBundle(o.give)})`,
                      })
                    }
                  >
                    Counter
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
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--parchment)' }}>
            Your Active Offers
          </div>
          {myOffers.map((o) => (
            <div
              key={o.id}
              style={{
                padding: 8,
                borderRadius: 8,
                background: 'rgba(0,0,0,0.3)',
                border: '1px solid rgba(255,255,255,0.12)',
                fontSize: 12,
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
                  <div style={{ fontSize: 11, color: '#4ade80' }}>
                    👍 {o.interestedBy.map((id) => gameState.players[id]?.name).join(', ')}
                  </div>
                )}
              </div>
              <button
                className="btn btn-danger"
                style={{ padding: '4px 8px', fontSize: 11 }}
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
          padding: 10,
          borderRadius: 10,
          background: 'rgba(0,0,0,0.25)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--parchment)' }}>
          Propose Player Trade
        </div>
        {!isMyMain && (
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Only the active player in their main phase can propose trades.
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 11 }}>
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4, color: '#fca5a5' }}>You Give</div>
            {RESOURCES.map((r) => (
              <div key={r} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                <span style={{ textTransform: 'capitalize' }}>{r}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="btn"
                    style={{ padding: '1px 6px', fontSize: 11 }}
                    onClick={() => setGive((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                  >
                    −
                  </button>
                  <span style={{ width: 14, textAlign: 'center', fontWeight: 700 }}>{give[r]}</span>
                  <button
                    className="btn"
                    style={{ padding: '1px 6px', fontSize: 11 }}
                    disabled={give[r] >= self.resources[r]}
                    onClick={() => setGive((g) => ({ ...g, [r]: g[r] + 1 }))}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div>
            <div style={{ fontWeight: 700, marginBottom: 4, color: '#86efac' }}>You Want</div>
            {RESOURCES.map((r) => (
              <div key={r} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 3 }}>
                <span style={{ textTransform: 'capitalize' }}>{r}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="btn"
                    style={{ padding: '1px 6px', fontSize: 11 }}
                    onClick={() => setGet((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }))}
                  >
                    −
                  </button>
                  <span style={{ width: 14, textAlign: 'center', fontWeight: 700 }}>{get[r]}</span>
                  <button
                    className="btn"
                    style={{ padding: '1px 6px', fontSize: 11 }}
                    onClick={() => setGet((g) => ({ ...g, [r]: g[r] + 1 }))}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <select
            className="input"
            style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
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
            style={{ fontSize: 12, padding: '6px 12px' }}
          >
            Send
          </button>
        </div>
      </div>

      {/* Maritime Trade */}
      <div
        style={{
          padding: 10,
          borderRadius: 10,
          background: 'rgba(0,0,0,0.25)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--parchment)' }}>
          Maritime / Harbor Trade
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {RESOURCES.map((r) => (
            <span
              key={r}
              style={{
                fontSize: 11,
                padding: '2px 7px',
                borderRadius: 999,
                background: rates[r] < 4 ? 'rgba(234, 179, 8, 0.2)' : 'rgba(255,255,255,0.08)',
                border: `1px solid ${rates[r] < 4 ? '#eab308' : 'rgba(255,255,255,0.1)'}`,
                textTransform: 'capitalize',
              }}
            >
              {r}: {rates[r]}:1
            </span>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
          <select
            className="input"
            style={{ flex: 1, padding: '5px 6px' }}
            value={marGive}
            onChange={(e) => setMarGive(e.target.value as Resource)}
          >
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                Give {rates[r]} {r}
              </option>
            ))}
          </select>
          <span>→</span>
          <select
            className="input"
            style={{ flex: 1, padding: '5px 6px' }}
            value={marGet}
            onChange={(e) => setMarGet(e.target.value as Resource)}
          >
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                1 {r} ({gameState.bank[r]})
              </option>
            ))}
          </select>
        </div>
        <button
          className="btn btn-primary"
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
          Trade {rates[marGive]} {marGive} → 1 {marGet}
        </button>
      </div>
    </div>
  );
};
