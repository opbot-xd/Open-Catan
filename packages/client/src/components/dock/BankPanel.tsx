import React, { useEffect, useMemo, useState } from 'react';
import { Anchor, ArrowRight, Check, Landmark } from 'lucide-react';
import {
  clientStateToRuleState,
  getActivePlayerId,
  getAvailableMaritimeRates,
  getBoardConfig,
  RESOURCES,
  type ClientGameState,
  type Resource,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface BankPanelProps {
  gameState: ClientGameState;
  selfId: string;
}

export const BankPanel: React.FC<BankPanelProps> = React.memo(({ gameState, selfId }) => {
  const self = gameState.self;
  const [marGive, setMarGive] = useState<Resource>('lumber');
  const [marGet, setMarGet] = useState<Resource>('ore');
  const [selectedRate, setSelectedRate] = useState<number>(4);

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

  const currentRates = availableRatesByRes[marGive] ?? [4];
  const bestRate = currentRates[0] ?? 4;

  // Default to best available rate whenever give resource or unlocked harbors change
  useEffect(() => {
    setSelectedRate(bestRate);
  }, [marGive, bestRate]);

  const effectiveRate = currentRates.includes(selectedRate) ? selectedRate : bestRate;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Bank & Harbor Maritime Trade */}
      {self && (
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            background: 'rgba(0,0,0,0.25)',
            border: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 17.5, color: 'var(--parchment)' }}>
            Bank &amp; Harbor Trade
          </div>

          {!canMaritime && (
            <div style={{ fontSize: 14.5, color: 'var(--text-muted)' }}>
              Wait for your main phase{gameState.settings.sbpAllowMaritime ? ' or SBP window' : ''} to trade with the bank or ports.
            </div>
          )}

          {/* Active Ports Summary */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {ownedPortsSummary.specifics.map((r) => (
              <span
                key={`port-${r}`}
                style={{
                  fontSize: 14,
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
                  fontSize: 14,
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
                fontSize: 14,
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

          {/* Give / Get Selectors */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: canMaritime ? 1 : 0.45 }}>
            <select
              className="input"
              aria-label="Resource to give to bank"
              style={{ flex: 1, fontSize: 15, padding: '8px 10px' }}
              disabled={!canMaritime}
              value={marGive}
              onChange={(e) => setMarGive(e.target.value as Resource)}
            >
              {RESOURCES.map((r) => (
                <option key={r} value={r}>
                  Give {RESOURCE_LABEL[r]} (have {self.resources[r]})
                </option>
              ))}
            </select>
            <ArrowRight size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
            <select
              className="input"
              aria-label="Resource to receive from bank"
              style={{ flex: 1, fontSize: 15, padding: '8px 10px' }}
              disabled={!canMaritime}
              value={marGet}
              onChange={(e) => setMarGet(e.target.value as Resource)}
            >
              {RESOURCES.map((r) => (
                <option key={r} value={r}>
                  Get 1 {RESOURCE_LABEL[r]} ({gameState.bank[r]})
                </option>
              ))}
            </select>
          </div>

          {/* Selectable Trade Ratios */}
          <div
            role="group"
            aria-label="Maritime trade rate"
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap', opacity: canMaritime ? 1 : 0.45 }}
          >
            {currentRates.map((rate) => {
              const active = effectiveRate === rate;
              const affordable = self.resources[marGive] >= rate;
              return (
                <button
                  key={rate}
                  type="button"
                  disabled={!canMaritime}
                  aria-pressed={active}
                  className={`btn ${canMaritime && active ? 'btn-primary' : ''}`}
                  style={{
                    flex: 1,
                    padding: '7px 10px',
                    fontSize: 15,
                    opacity: affordable ? 1 : 0.6,
                  }}
                  onClick={() => setSelectedRate(rate)}
                >
                  {active && <Check size={12} strokeWidth={2.75} aria-hidden="true" />}
                  <span>
                    {rate}:1 {rate === 2 ? 'Port' : rate === 3 ? '3:1 Port' : 'Bank'}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '10px 14px', fontSize: 16 }}
            disabled={
              !canMaritime ||
              marGive === marGet ||
              self.resources[marGive] < effectiveRate ||
              gameState.bank[marGet] < 1
            }
            onClick={() =>
              wsClient.sendAction({
                type: 'maritimeTrade',
                giveResource: marGive,
                giveAmount: effectiveRate,
                getResource: marGet,
              })
            }
          >
            Trade {effectiveRate} {RESOURCE_LABEL[marGive]} → 1 {RESOURCE_LABEL[marGet]}
          </button>
        </div>
      )}

      {/* Bank Stock */}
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
                  {gameState.bank[r]} / {getBoardConfig(gameState.settings.boardSize).bankInitialCount}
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
