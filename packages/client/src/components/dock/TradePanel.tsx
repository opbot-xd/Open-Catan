import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeftRight, Check, Globe, Layers, RotateCcw, Send } from 'lucide-react';
import {
  emptyResourceCounts,
  getActivePlayerId,
  getIncomingTradeOffers,
  hasResources,
  RESOURCES,
  type ClientGameState,
  type Resource,
  type ResourceCounts,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { soundEngine } from '../../audio/soundEngine.js';
import { wsClient } from '../../net/wsClient.js';
import { COLOR_HEX, RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';
import { useTradeDrag } from './TradeDragContext.js';
import { TradeDropZone } from './TradeDropZone.js';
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
  const { startDrag, registerDropHandler, justDraggedRef } = useTradeDrag();

  const activeId = getActivePlayerId(gameState);
  const isMyMain = gameState.phase === 'main' && activeId === selfId;

  useEffect(() => {
    if (!self || !isMyMain) {
      registerDropHandler(null);
      return;
    }

    registerDropHandler(({ resource, source, target }) => {
      if (target === 'outside') {
        if (source === 'give') {
          setGive((g) => {
            if (g[resource] <= 0) return g;
            soundEngine.play('cardWhoosh');
            return { ...g, [resource]: g[resource] - 1 };
          });
        } else if (source === 'get') {
          setGet((g) => {
            if (g[resource] <= 0) return g;
            soundEngine.play('cardWhoosh');
            return { ...g, [resource]: g[resource] - 1 };
          });
        }
        return;
      }

      if (target === 'give' && source !== 'give') {
        if (source === 'get') {
          if (get[resource] === 1 && self.resources[resource] - give[resource] > 0) {
            setGet((prev) => ({ ...prev, [resource]: 0 }));
            setGive((prev) => ({ ...prev, [resource]: prev[resource] + 1 }));
            soundEngine.play('cardSnap');
          }
          return;
        }
        if (get[resource] > 0) return;
        setGive((prev) => {
          if (prev[resource] >= self.resources[resource]) return prev;
          soundEngine.play('cardSnap');
          return { ...prev, [resource]: prev[resource] + 1 };
        });
        return;
      }

      if (target === 'get' && source !== 'get') {
        if (source === 'give') {
          if (give[resource] === 1) {
            setGive((prev) => ({ ...prev, [resource]: 0 }));
            setGet((prev) => ({ ...prev, [resource]: prev[resource] + 1 }));
            soundEngine.play('cardSnap');
          }
          return;
        }
        if (give[resource] > 0) return;
        setGet((prev) => {
          soundEngine.play('cardSnap');
          return { ...prev, [resource]: prev[resource] + 1 };
        });
      }
    });

    return () => registerDropHandler(null);
  }, [self, isMyMain, give, get, registerDropHandler]);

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
    soundEngine.play('cardWhoosh');
    wsClient.sendAction({
      type: 'offerTrade',
      toPlayerIds: targetId === 'all' ? null : [targetId],
      give,
      get,
    });
    setGive(emptyResourceCounts());
    setGet(emptyResourceCounts());
  };

  const clearAll = () => {
    if (giveSum === 0 && getSum === 0) return;
    soundEngine.play('cardWhoosh');
    setGive(emptyResourceCounts());
    setGet(emptyResourceCounts());
  };

  const addGive = (r: Resource) => {
    if (!isMyMain || get[r] > 0 || give[r] >= self.resources[r]) return;
    soundEngine.play('cardSnap');
    setGive((g) => ({ ...g, [r]: g[r] + 1 }));
  };

  const addGet = (r: Resource) => {
    if (!isMyMain || give[r] > 0) return;
    soundEngine.play('cardSnap');
    setGet((g) => ({ ...g, [r]: g[r] + 1 }));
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
          padding: 12,
          borderRadius: 10,
          background:
            'linear-gradient(180deg, rgba(28, 20, 14, 0.72) 0%, rgba(16, 11, 8, 0.84) 100%)',
          border: '1px solid rgba(212, 168, 92, 0.24)',
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--parchment)' }}>
            Propose Player Trade
          </div>
          {isMyMain && (
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 600 }}>
              Drag cards or tap chips
            </span>
          )}
        </div>

        {!isMyMain && (
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.4 }}>
            {gameState.phase === 'sbp'
              ? 'Player trading is disabled during Special Building Phase — use the Bank tab for Bank / Harbor trades.'
              : 'Only the active player in their main phase can propose trades.'}
          </div>
        )}

        {/* Recipient Selector Buttons */}
        <div
          role="group"
          aria-label="Trade recipient"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 5,
            opacity: isMyMain ? 1 : 0.45,
          }}
        >
          <button
            type="button"
            disabled={!isMyMain}
            aria-pressed={targetId === 'all'}
            onClick={() => setTargetId('all')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 9px',
              borderRadius: 6,
              fontSize: 11.5,
              fontWeight: 700,
              cursor: isMyMain ? 'pointer' : 'not-allowed',
              background: targetId === 'all' ? 'rgba(234, 179, 8, 0.24)' : 'rgba(0,0,0,0.32)',
              border:
                targetId === 'all'
                  ? '1.5px solid #fde047'
                  : '1px solid rgba(255,255,255,0.14)',
              color: targetId === 'all' ? '#fde047' : 'var(--text-main)',
            }}
          >
            <Globe size={12} aria-hidden="true" />
            <span>Everyone</span>
            {targetId === 'all' && <Check size={11} strokeWidth={2.75} aria-hidden="true" />}
          </button>

          {gameState.turnOrder
            .filter((id) => id !== selfId)
            .map((id) => {
              const p = gameState.players[id];
              if (!p) return null;
              const selected = targetId === id;
              const cHex = COLOR_HEX[p.color]?.fill ?? '#eab308';
              return (
                <button
                  key={id}
                  type="button"
                  disabled={!isMyMain}
                  aria-pressed={selected}
                  onClick={() => setTargetId(id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 9px',
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: isMyMain ? 'pointer' : 'not-allowed',
                    background: selected ? `${cHex}33` : 'rgba(0,0,0,0.32)',
                    border: selected
                      ? `1.5px solid ${cHex}`
                      : '1px solid rgba(255,255,255,0.14)',
                    color: '#f8fafc',
                  }}
                >
                  <PlayerColorDot color={p.color} size={8} />
                  <span>{p.name}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      color: 'var(--text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                    }}
                    title={`${p.resourceCount} resource cards`}
                  >
                    <Layers size={10} aria-hidden="true" />
                    <span>{p.resourceCount}</span>
                  </span>
                  {selected && <Check size={11} strokeWidth={2.75} aria-hidden="true" />}
                </button>
              );
            })}
        </div>

        {/* Twin Drop Zones + Brass Conduit */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 30px minmax(0, 1fr)',
            gap: 6,
            alignItems: 'stretch',
            opacity: isMyMain ? 1 : 0.45,
          }}
        >
          <TradeDropZone
            zone="give"
            title="YOU GIVE"
            subtitle="From your hand"
            counts={give}
            otherCounts={get}
            disabled={!isMyMain}
            onRemoveOne={(r) => {
              soundEngine.play('cardWhoosh');
              setGive((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }));
            }}
            onClearZone={() => {
              soundEngine.play('cardWhoosh');
              setGive(emptyResourceCounts());
            }}
            onStartStagedDrag={(e, r) =>
              startDrag(e, {
                resource: r,
                source: 'give',
                canDropGive: false,
                canDropGet: give[r] === 1,
              })
            }
          />

          {/* Center Brass Conduit */}
          <div
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg
              width="30"
              height="100%"
              viewBox="0 0 30 120"
              preserveAspectRatio="none"
              aria-hidden="true"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
            >
              <line
                x1="15"
                y1="6"
                x2="15"
                y2="114"
                stroke={canSendOffer ? '#eab308' : 'rgba(212, 168, 92, 0.3)'}
                strokeWidth="2"
                strokeDasharray={canSendOffer ? undefined : '4 4'}
              />
            </svg>
            <motion.div
              animate={{ rotate: canSendOffer ? 180 : 0 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
              style={{
                position: 'relative',
                zIndex: 2,
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: canSendOffer
                  ? 'linear-gradient(135deg, #fde047 0%, #eab308 100%)'
                  : '#2b1e14',
                border: `1.5px solid ${canSendOffer ? '#fef9c3' : 'rgba(212, 168, 92, 0.45)'}`,
                color: canSendOffer ? '#1c1308' : '#fde047',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
              }}
            >
              <ArrowLeftRight size={14} strokeWidth={2.5} aria-hidden="true" />
            </motion.div>
          </div>

          <TradeDropZone
            zone="get"
            title="YOU WANT"
            subtitle="From partner"
            counts={get}
            otherCounts={give}
            disabled={!isMyMain}
            onRemoveOne={(r) => {
              soundEngine.play('cardWhoosh');
              setGet((g) => ({ ...g, [r]: Math.max(0, g[r] - 1) }));
            }}
            onClearZone={() => {
              soundEngine.play('cardWhoosh');
              setGet(emptyResourceCounts());
            }}
            onStartStagedDrag={(e, r) =>
              startDrag(e, {
                resource: r,
                source: 'get',
                canDropGive: get[r] === 1 && self.resources[r] - give[r] > 0,
                canDropGet: false,
              })
            }
          />
        </div>

        {/* Interactive 5-Card Resource Deck Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(5, 1fr)',
            gap: 6,
            opacity: isMyMain ? 1 : 0.45,
          }}
        >
          {RESOURCES.map((r) => {
            const remaining = self.resources[r] - give[r];
            const canGive = isMyMain && remaining > 0 && get[r] === 0;
            const canWant = isMyMain && give[r] === 0;
            const canDragCard = isMyMain && (canGive || canWant);

            return (
              <div
                key={r}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <motion.button
                  type="button"
                  disabled={!canDragCard}
                  whileHover={canDragCard ? { y: -3 } : undefined}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  onPointerDown={(e) => {
                    if (!canDragCard) return;
                    startDrag(e, {
                      resource: r,
                      source: 'palette',
                      canDropGive: canGive,
                      canDropGet: canWant,
                    });
                  }}
                  onClick={() => {
                    if (!isMyMain || justDraggedRef.current) return;
                    if (canWant && !canGive) addGet(r);
                    else if (canGive) addGive(r);
                  }}
                  aria-label={
                    !isMyMain
                      ? RESOURCE_LABEL[r]
                      : canGive
                        ? `Offer ${RESOURCE_LABEL[r]} (${remaining} left in hand)`
                        : `Request ${RESOURCE_LABEL[r]}`
                  }
                  title={
                    !isMyMain
                      ? RESOURCE_LABEL[r]
                      : canGive && canWant
                        ? `Drag ${RESOURCE_LABEL[r]} to Give or Want (or click to offer)`
                        : canWant
                          ? `Drag ${RESOURCE_LABEL[r]} to Want (0 remaining in hand)`
                          : `Drag ${RESOURCE_LABEL[r]} to Give`
                  }
                  className="trade-card-interactive"
                  style={{
                    position: 'relative',
                    width: '100%',
                    padding: 0,
                    background: '#1a120b',
                    aspectRatio: '54 / 76',
                    borderRadius: 7,
                    overflow: 'hidden',
                    border: `1.5px solid ${
                      give[r] > 0
                        ? '#f59e0b'
                        : get[r] > 0
                          ? '#22c55e'
                          : `${RESOURCE_COLOR[r]}aa`
                    }`,
                    boxShadow: '0 4px 10px rgba(0,0,0,0.45)',
                    cursor: canDragCard ? 'grab' : 'default',
                    touchAction: canDragCard ? 'none' : undefined,
                    userSelect: 'none',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${r}`)}
                    alt={RESOURCE_LABEL[r]}
                    draggable={false}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                      opacity: remaining > 0 ? 1 : 0.72,
                    }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      top: 3,
                      right: 3,
                      minWidth: 17,
                      height: 17,
                      padding: '0 4px',
                      borderRadius: 999,
                      background: remaining > 0 ? '#eab308' : '#334155',
                      color: remaining > 0 ? '#1c1308' : '#cbd5e1',
                      fontSize: 10.5,
                      fontWeight: 900,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.6)',
                    }}
                  >
                    {remaining}
                  </span>
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: 0,
                      padding: '8px 2px 2px',
                      background: 'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.92) 55%)',
                      fontSize: 10.5,
                      fontWeight: 800,
                      color: '#f8fafc',
                      textAlign: 'center',
                    }}
                  >
                    {RESOURCE_LABEL[r]}
                  </div>
                </motion.button>

                {/* Rapid Click Micro-Action Buttons */}
                <div style={{ display: 'flex', width: '100%', gap: 3 }}>
                  <button
                    type="button"
                    disabled={!canGive}
                    onClick={() => addGive(r)}
                    title={`Offer 1 ${RESOURCE_LABEL[r]}`}
                    style={{
                      flex: 1,
                      padding: '3px 0',
                      borderRadius: 4,
                      border: '1px solid rgba(248, 113, 113, 0.35)',
                      background: canGive ? 'rgba(153, 27, 27, 0.45)' : 'rgba(255,255,255,0.04)',
                      color: canGive ? '#fecaca' : 'var(--text-muted)',
                      fontSize: 10.5,
                      fontWeight: 800,
                      cursor: canGive ? 'pointer' : 'not-allowed',
                      opacity: canGive ? 1 : 0.4,
                    }}
                  >
                    ← Give
                  </button>
                  <button
                    type="button"
                    disabled={!canWant}
                    onClick={() => addGet(r)}
                    title={`Request 1 ${RESOURCE_LABEL[r]}`}
                    style={{
                      flex: 1,
                      padding: '3px 0',
                      borderRadius: 4,
                      border: '1px solid rgba(74, 222, 128, 0.35)',
                      background: canWant ? 'rgba(20, 83, 45, 0.55)' : 'rgba(255,255,255,0.04)',
                      color: canWant ? '#bbf7d0' : 'var(--text-muted)',
                      fontSize: 10.5,
                      fontWeight: 800,
                      cursor: canWant ? 'pointer' : 'not-allowed',
                      opacity: canWant ? 1 : 0.4,
                    }}
                  >
                    Want →
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Validation Hint */}
        {isMyMain &&
          (hasSameResourceOverlap ? (
            <div role="alert" style={{ fontSize: 12, color: '#fca5a5', lineHeight: 1.35 }}>
              You cannot trade the same resource on both sides.
            </div>
          ) : (giveSum > 0 && getSum === 0) || (getSum > 0 && giveSum === 0) ? (
            <div role="alert" style={{ fontSize: 12, color: '#fca5a5', lineHeight: 1.35 }}>
              Select at least 1 card on both sides — free trades / gifting are not allowed.
            </div>
          ) : null)}

        {/* CTA Footer */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {(giveSum > 0 || getSum > 0) && isMyMain && (
            <button
              type="button"
              className="btn"
              onClick={clearAll}
              style={{ padding: '9px 11px', fontSize: 12.5 }}
              title="Reset staged trade"
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSendOffer}
            onClick={sendOffer}
            style={{
              flex: 1,
              fontSize: 14,
              padding: '10px 16px',
              boxShadow: canSendOffer ? '0 4px 14px rgba(234, 179, 8, 0.32)' : undefined,
            }}
          >
            <Send size={15} aria-hidden="true" />
            <span>Send Trade Offer</span>
          </button>
        </div>
      </div>
    </div>
  );
});
