import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Anchor, ArrowLeftRight, Landmark, RotateCcw } from 'lucide-react';
import {
  clientStateToRuleState,
  emptyResourceCounts,
  getActivePlayerId,
  getAvailableMaritimeRates,
  getBoardConfig,
  planMaritimeTrade,
  RESOURCES,
  type ClientGameState,
  type Resource,
  type ResourceCounts,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { soundEngine } from '../../audio/soundEngine.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { useTradeDrag } from './TradeDragContext.js';
import { TradeDropZone } from './TradeDropZone.js';

interface BankPanelProps {
  gameState: ClientGameState;
  selfId: string;
}

export const BankPanel: React.FC<BankPanelProps> = React.memo(({ gameState, selfId }) => {
  const self = gameState.self;
  const [give, setGive] = useState<ResourceCounts>(() => emptyResourceCounts());
  const [get, setGet] = useState<ResourceCounts>(() => emptyResourceCounts());
  const [tradeError, setTradeError] = useState<string | null>(null);
  const { startDrag, registerDropHandler } = useTradeDrag();

  const activeId = getActivePlayerId(gameState);
  const isMyMain = gameState.phase === 'main' && activeId === selfId;
  const isMySbpMaritime =
    gameState.phase === 'sbp' && activeId === selfId && gameState.settings.sbpAllowMaritime;
  const canMaritime = isMyMain || isMySbpMaritime;

  const availableRatesByRes = useMemo(() => {
    const fallback = {
      lumber: [4],
      brick: [4],
      wool: [4],
      grain: [4],
      ore: [4],
    } as Record<Resource, number[]>;
    if (!self) return fallback;
    return getAvailableMaritimeRates(clientStateToRuleState(gameState), selfId);
  }, [gameState, self, selfId]);

  const ownedPortsSummary = useMemo(() => {
    if (!self) return { generic: false, specifics: [] as Resource[] };
    const ownedVerts = new Set([...self.pieces.settlements, ...self.pieces.cities]);
    let generic = false;
    const specSet = new Set<Resource>();
    for (const h of gameState.board.harbors) {
      if (ownedVerts.has(h.v1) || ownedVerts.has(h.v2)) {
        if (h.type === 'generic') generic = true;
        else specSet.add(h.type);
      }
    }
    return { generic, specifics: RESOURCES.filter((r) => specSet.has(r)) };
  }, [gameState.board.harbors, self]);

  useEffect(() => {
    if (!canMaritime) {
      setGive(emptyResourceCounts());
      setGet(emptyResourceCounts());
      setTradeError(null);
    }
  }, [canMaritime]);

  useEffect(() => {
    if (!self || !canMaritime) {
      registerDropHandler(null);
      return;
    }

    registerDropHandler(({ resource, source, target }) => {
      setTradeError(null);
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
          if (give[resource] === 1 && gameState.bank[resource] - get[resource] > 0) {
            setGive((prev) => ({ ...prev, [resource]: 0 }));
            setGet((prev) => ({ ...prev, [resource]: prev[resource] + 1 }));
            soundEngine.play('cardSnap');
          }
          return;
        }
        if (give[resource] > 0) return;
        setGet((prev) => {
          if (prev[resource] >= gameState.bank[resource]) return prev;
          soundEngine.play('cardSnap');
          return { ...prev, [resource]: prev[resource] + 1 };
        });
      }
    });

    return () => registerDropHandler(null);
  }, [self, canMaritime, give, get, gameState.bank, registerDropHandler]);

  const giveSum = RESOURCES.reduce((s, r) => s + give[r], 0);
  const getSum = RESOURCES.reduce((s, r) => s + get[r], 0);
  const hasSelection = giveSum > 0 || getSum > 0;

  const adjustGive = (r: Resource, delta: 1 | -1) => {
    if (!self || !canMaritime) return;
    setTradeError(null);
    if (delta === -1) {
      setGive((prev) => {
        if (prev[r] <= 0) return prev;
        soundEngine.play('cardWhoosh');
        return { ...prev, [r]: prev[r] - 1 };
      });
      return;
    }
    if (get[r] > 0 || self.resources[r] - give[r] <= 0) return;
    soundEngine.play('cardSnap');
    setGive((prev) => ({ ...prev, [r]: prev[r] + 1 }));
  };

  const adjustGet = (r: Resource, delta: 1 | -1) => {
    if (!self || !canMaritime) return;
    setTradeError(null);
    if (delta === -1) {
      setGet((prev) => {
        if (prev[r] <= 0) return prev;
        soundEngine.play('cardWhoosh');
        return { ...prev, [r]: prev[r] - 1 };
      });
      return;
    }
    if (give[r] > 0 || gameState.bank[r] - get[r] <= 0) return;
    soundEngine.play('cardSnap');
    setGet((prev) => ({ ...prev, [r]: prev[r] + 1 }));
  };

  const clearAll = () => {
    if (!hasSelection) return;
    soundEngine.play('cardWhoosh');
    setGive(emptyResourceCounts());
    setGet(emptyResourceCounts());
    setTradeError(null);
  };

  const executeBankTrade = () => {
    if (!self || !canMaritime || !hasSelection) return;
    const plan = planMaritimeTrade(
      give,
      get,
      availableRatesByRes,
      self.resources,
      gameState.bank,
    );
    if (!plan.ok) {
      setTradeError(plan.reason);
      useGameStore.getState().addToast(plan.reason, 'error');
      soundEngine.play('error');
      return;
    }
    setTradeError(null);
    soundEngine.play('cardWhoosh');
    for (const leg of plan.trades) {
      wsClient.sendAction({
        type: 'maritimeTrade',
        giveResource: leg.giveResource,
        giveAmount: leg.giveAmount,
        getResource: leg.getResource,
      });
    }
    setGive(emptyResourceCounts());
    setGet(emptyResourceCounts());
  };

  const bankMax = getBoardConfig(gameState.settings.boardSize).bankInitialCount;
  const isPlanReady =
    !!self &&
    canMaritime &&
    giveSum > 0 &&
    getSum > 0 &&
    planMaritimeTrade(give, get, availableRatesByRes, self.resources, gameState.bank).ok;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Bank & Harbor Maritime Trade */}
      {self && (
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            background:
              'linear-gradient(180deg, rgba(28, 20, 14, 0.72) 0%, rgba(16, 11, 8, 0.84) 100%)',
            border: '1px solid rgba(212, 168, 92, 0.24)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontWeight: 800, fontSize: 17, color: 'var(--parchment)' }}>
              Bank &amp; Harbor Trade
            </div>
            {canMaritime && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                Drag cards into Give or Get
              </span>
            )}
          </div>

          {!canMaritime && (
            <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>
              Wait for your main phase{gameState.settings.sbpAllowMaritime ? ' or SBP window' : ''} to trade with the bank or ports.
            </div>
          )}

          {/* Active Ports Summary */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {ownedPortsSummary.specifics.map((r) => (
              <span
                key={`port-${r}`}
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 5,
                  background: 'rgba(234, 179, 8, 0.2)',
                  border: '1px solid #eab308',
                  color: '#fde047',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Anchor size={11} aria-hidden="true" />
                <span>2:1 {RESOURCE_LABEL[r]} Port</span>
              </span>
            ))}
            {ownedPortsSummary.generic && (
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 5,
                  background: 'rgba(234, 179, 8, 0.2)',
                  border: '1px solid #eab308',
                  color: '#fde047',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <Anchor size={12} aria-hidden="true" />
                <span>3:1 Any Port</span>
              </span>
            )}
            <span
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                padding: '3px 9px',
                borderRadius: 5,
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: 'var(--text-muted)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Landmark size={11} aria-hidden="true" />
              <span>4:1 Bank</span>
            </span>
          </div>

          {/* Twin Drop Zones + Brass Conduit */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) 30px minmax(0, 1fr)',
              gap: 6,
              alignItems: 'stretch',
              opacity: canMaritime ? 1 : 0.45,
            }}
          >
            <TradeDropZone
              zone="give"
              title="YOU GIVE"
              subtitle="To bank / port"
              counts={give}
              disabled={!canMaritime}
              onRemoveOne={(r) => adjustGive(r, -1)}
              onClearZone={() => {
                soundEngine.play('cardWhoosh');
                setGive(emptyResourceCounts());
                setTradeError(null);
              }}
              onStartStagedDrag={(e, r) =>
                startDrag(e, {
                  resource: r,
                  source: 'give',
                  canDropGive: false,
                  canDropGet: give[r] === 1 && gameState.bank[r] - get[r] > 0,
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
                  stroke={isPlanReady ? '#eab308' : 'rgba(212, 168, 92, 0.3)'}
                  strokeWidth="2"
                  strokeDasharray={isPlanReady ? undefined : '4 4'}
                />
              </svg>
              <motion.div
                animate={{ rotate: isPlanReady ? 180 : 0 }}
                transition={{ duration: 0.24, ease: 'easeOut' }}
                style={{
                  position: 'relative',
                  zIndex: 2,
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: isPlanReady
                    ? 'linear-gradient(135deg, #fde047 0%, #eab308 100%)'
                    : '#2b1e14',
                  border: `1.5px solid ${isPlanReady ? '#fef9c3' : 'rgba(212, 168, 92, 0.45)'}`,
                  color: isPlanReady ? '#1c1308' : '#fde047',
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
              title="YOU GET"
              subtitle="From bank"
              counts={get}
              disabled={!canMaritime}
              onRemoveOne={(r) => adjustGet(r, -1)}
              onClearZone={() => {
                soundEngine.play('cardWhoosh');
                setGet(emptyResourceCounts());
                setTradeError(null);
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

          {/* 5-Card Interactive Resource Deck Bar (Drag-and-Drop) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, 1fr)',
              gap: 7,
              opacity: canMaritime ? 1 : 0.45,
            }}
          >
            {RESOURCES.map((r) => {
              const remaining = self.resources[r] - give[r];
              const bankRemaining = gameState.bank[r] - get[r];
              const canGive = canMaritime && remaining > 0 && get[r] === 0;
              const canGet = canMaritime && bankRemaining > 0 && give[r] === 0;
              const canDragCard = canGive || canGet;
              const bestRate = availableRatesByRes[r]?.[0] ?? 4;

              return (
                <motion.button
                  key={r}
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
                      canDropGet: canGet,
                    });
                  }}
                  aria-label={
                    !canMaritime
                      ? RESOURCE_LABEL[r]
                      : `Drag ${RESOURCE_LABEL[r]} (${remaining} in hand, ${bestRate}:1 rate)`
                  }
                  title={
                    !canMaritime
                      ? RESOURCE_LABEL[r]
                      : `Drag ${RESOURCE_LABEL[r]} to Give or Get (${bestRate}:1 best rate)`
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
                      left: 3,
                      padding: '1px 4px',
                      borderRadius: 4,
                      background: 'rgba(15, 23, 42, 0.85)',
                      border: '1px solid rgba(251, 191, 36, 0.5)',
                      color: '#fde047',
                      fontSize: 10,
                      fontWeight: 800,
                      lineHeight: 1.2,
                    }}
                  >
                    {bestRate}:1
                  </span>
                  <span
                    style={{
                      position: 'absolute',
                      top: 3,
                      right: 3,
                      minWidth: 20,
                      height: 20,
                      padding: '0 4px',
                      borderRadius: 999,
                      background: remaining > 0 ? '#eab308' : '#334155',
                      color: remaining > 0 ? '#1c1308' : '#cbd5e1',
                      fontSize: 12,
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
                      padding: '8px 2px 3px',
                      background: 'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.92) 55%)',
                      fontSize: 12,
                      fontWeight: 800,
                      color: '#f8fafc',
                      textAlign: 'center',
                    }}
                  >
                    {RESOURCE_LABEL[r]}
                  </div>
                </motion.button>
              );
            })}
          </div>

          {tradeError && (
            <div role="alert" style={{ fontSize: 13.5, fontWeight: 600, color: '#fca5a5', lineHeight: 1.35 }}>
              {tradeError}
            </div>
          )}

          {/* CTA Footer */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {hasSelection && canMaritime && (
              <button
                type="button"
                className="btn"
                onClick={clearAll}
                style={{ padding: '9px 11px', fontSize: 14.5 }}
                title="Reset staged bank trade"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canMaritime || !hasSelection}
              onClick={executeBankTrade}
              style={{
                flex: 1,
                fontSize: 16,
                padding: '10px 16px',
                boxShadow: isPlanReady ? '0 4px 14px rgba(234, 179, 8, 0.32)' : undefined,
              }}
            >
              <Landmark size={15} aria-hidden="true" />
              <span>Trade with Bank</span>
            </button>
          </div>
        </div>
      )}

      {/* Bank Stock */}
      {gameState.settings.showBankStats && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 17, color: 'var(--parchment)' }}>Bank Stock</div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {RESOURCES.map((r) => (
              <div
                key={r}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '9px 10px',
                  borderRadius: 10,
                  border: '1.5px solid rgba(255,255,255,0.1)',
                  background: 'rgba(0,0,0,0.25)',
                  color: 'var(--text-main)',
                }}
              >
                <img
                  src={assetManager.getUrl(`card_${r}`)}
                  alt={RESOURCE_LABEL[r]}
                  style={{ width: 34, height: 48, objectFit: 'cover', borderRadius: 4 }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>{RESOURCE_LABEL[r]}</div>
                  <div style={{ fontSize: 14.5, color: 'var(--text-muted)' }}>
                    {gameState.bank[r]} / {bankMax}
                  </div>
                </div>
              </div>
            ))}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '9px 10px',
                borderRadius: 10,
                border: '1.5px solid rgba(255,255,255,0.1)',
                background: 'rgba(0,0,0,0.25)',
              }}
            >
              <img
                src={assetManager.getUrl('dev_back')}
                alt="Dev Deck"
                style={{ width: 30, height: 42, objectFit: 'cover', borderRadius: 4 }}
              />
              <div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>Dev Deck</div>
                <div style={{ fontSize: 14.5, color: 'var(--text-muted)' }}>
                  {gameState.devDeckCount} left
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {self && (
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 15,
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={self.autoCollect}
            onChange={(e) => wsClient.send({ type: 'setAutoCollect', autoCollect: e.target.checked })}
          />
          <span>Auto-collect dice resources (skip clicking glowing hexes)</span>
        </label>
      )}
    </div>
  );
});
