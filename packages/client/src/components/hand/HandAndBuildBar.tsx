import React from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Castle, Home, Route, ScrollText } from 'lucide-react';
import {
  BUILDING_COSTS,
  clientStateToRuleState,
  getActivePlayerId,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  hasResources,
  PIECE_LIMITS,
  RESOURCES,
  type ClientGameState,
  type DevCardType,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { useTradeDrag } from '../dock/TradeDragContext.js';
import { DevCardsTray } from './DevCardsTray.js';

interface HandAndBuildBarProps {
  gameState: ClientGameState;
  selfId: string;
}

export const HandAndBuildBar: React.FC<HandAndBuildBarProps> = React.memo(({ gameState, selfId }) => {
  const buildMode = useGameStore((s) => s.buildMode);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  const setDevModal = useGameStore((s) => s.setDevModal);
  const dockTab = useGameStore((s) => s.dockTab);
  const { startDrag } = useTradeDrag();

  const self = gameState.self;
  if (!self) return null;

  const activeId = getActivePlayerId(gameState);
  const isMyMain = gameState.phase === 'main' && activeId === selfId;
  const isMySbp = gameState.phase === 'sbp' && activeId === selfId;
  const canBuildPhase = isMyMain || isMySbp;

  const ruleState = clientStateToRuleState(gameState);

  const legalRoadsCount = canBuildPhase ? getLegalRoadEdges(ruleState, selfId).length : 0;
  const legalSetsCount = canBuildPhase ? getLegalSettlementVertices(ruleState, selfId, false).length : 0;
  const legalCitiesCount = canBuildPhase ? getLegalCityVertices(ruleState, selfId).length : 0;

  const remRoads = PIECE_LIMITS.roads - self.pieces.roads.length;
  const remSets = PIECE_LIMITS.settlements - self.pieces.settlements.length;
  const remCities = PIECE_LIMITS.cities - self.pieces.cities.length;

  const roadReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : remRoads <= 0
      ? 'No roads left'
      : !hasResources(self.resources, BUILDING_COSTS.road)
        ? 'Need 1 Wood + 1 Brick'
        : legalRoadsCount === 0
          ? 'No legal connected edges'
          : '';

  const setReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : remSets <= 0
      ? 'No settlements left'
      : !hasResources(self.resources, BUILDING_COSTS.settlement)
        ? 'Need 1 Wood + 1 Brick + 1 Sheep + 1 Grain'
        : legalSetsCount === 0
          ? 'No legal vertices'
          : '';

  const cityReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : remCities <= 0
      ? 'No cities left'
      : !hasResources(self.resources, BUILDING_COSTS.city)
        ? 'Need 3 Ore + 2 Grain'
        : legalCitiesCount === 0
          ? 'Need an existing settlement to upgrade'
          : '';

  const devReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : gameState.devDeckCount <= 0
      ? 'Dev deck empty'
      : !hasResources(self.resources, BUILDING_COSTS.devCard)
        ? 'Need 1 Ore + 1 Sheep + 1 Grain'
        : '';

  const canPlayDevPhase =
    (isMyMain ||
      (gameState.phase === 'roll' && activeId === selfId) ||
      (isMySbp && gameState.settings.sbpAllowPlayDevCards)) &&
    !self.playedDevThisTurn;

  const playDev = (type: DevCardType) => {
    if (type === 'knight') wsClient.sendAction({ type: 'playKnight' });
    else if (type === 'roadBuilding') wsClient.sendAction({ type: 'playRoadBuilding' });
    else if (type === 'yearOfPlenty') setDevModal('yearOfPlenty');
    else if (type === 'monopoly') setDevModal('monopoly');
  };

  return (
    <div
      style={{
        padding: '8px 10px',
        borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
        background: 'rgba(0, 0, 0, 0.22)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {/* 5 Resource Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
        {RESOURCES.map((r) => {
          const count = self.resources[r];
          const canMaritimeDrag =
            dockTab === 'bank' &&
            activeId === selfId &&
            (isMyMain || (isMySbp && gameState.settings.sbpAllowMaritime));
          const canDragTrade = ((dockTab === 'trade' && isMyMain) || canMaritimeDrag) && count > 0;
          return (
            <motion.div
              key={r}
              whileHover={canDragTrade ? { y: -3 } : undefined}
              transition={{ duration: 0.14, ease: 'easeOut' }}
              onPointerDown={(e) => {
                if (!canDragTrade) return;
                startDrag(e, {
                  resource: r,
                  source: 'hand',
                  canDropGive: true,
                  canDropGet: false,
                });
              }}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                opacity: count > 0 ? 1 : 0.38,
                cursor: canDragTrade ? 'grab' : 'default',
                touchAction: canDragTrade ? 'none' : undefined,
                userSelect: 'none',
              }}
              title={
                canDragTrade
                  ? `${RESOURCE_LABEL[r]}: ${count} — Drag into "You Give" to trade`
                  : `${RESOURCE_LABEL[r]}: ${count}`
              }
            >
              <img
                src={assetManager.getUrl(`card_${r}`)}
                alt={RESOURCE_LABEL[r]}
                draggable={false}
                style={{
                  width: '100%',
                  maxWidth: 64,
                  aspectRatio: '54 / 76',
                  objectFit: 'cover',
                  borderRadius: 6,
                  border: canDragTrade
                    ? '1.5px solid rgba(253, 224, 71, 0.72)'
                    : count > 0
                      ? '1px solid rgba(253, 224, 71, 0.5)'
                      : '1px solid rgba(255,255,255,0.12)',
                }}
              />
              <span
                style={{
                  position: 'absolute',
                  top: -4,
                  right: -4,
                  minWidth: 22,
                  height: 22,
                  borderRadius: 999,
                  background: count > 0 ? '#eab308' : '#334155',
                  color: count > 0 ? '#1c1308' : '#e2e8f0',
                  fontSize: 13,
                  fontWeight: 900,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 5px',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.5)',
                }}
              >
                {count}
              </span>
            </motion.div>
          );
        })}
      </div>

      {/* Dev Cards Tray */}
      <DevCardsTray
        gameState={gameState}
        self={self}
        canPlayDevPhase={canPlayDevPhase}
        onPlayDev={playDev}
      />

      {/* Build Buttons */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button
          type="button"
          aria-pressed={buildMode === 'road'}
          className={`btn ${buildMode === 'road' ? 'btn-primary' : ''}`}
          style={{ padding: '7px 8px', fontSize: 14.5 }}
          disabled={!!roadReason}
          title={roadReason || 'Build Road (1 Wood, 1 Brick)'}
          onClick={() => setBuildMode(buildMode === 'road' ? 'none' : 'road')}
        >
          <Route size={13} aria-hidden="true" />
          <span>Road ({remRoads})</span>
        </button>
        <button
          type="button"
          aria-pressed={buildMode === 'settlement'}
          className={`btn ${buildMode === 'settlement' ? 'btn-primary' : ''}`}
          style={{ padding: '7px 8px', fontSize: 14.5 }}
          disabled={!!setReason}
          title={setReason || 'Build Settlement (1 Wood, 1 Brick, 1 Sheep, 1 Grain)'}
          onClick={() => setBuildMode(buildMode === 'settlement' ? 'none' : 'settlement')}
        >
          <Home size={13} aria-hidden="true" />
          <span>Settle ({remSets})</span>
        </button>
        <button
          type="button"
          aria-pressed={buildMode === 'city'}
          className={`btn ${buildMode === 'city' ? 'btn-primary' : ''}`}
          style={{ padding: '7px 8px', fontSize: 14.5 }}
          disabled={!!cityReason}
          title={cityReason || 'Upgrade to City (3 Ore, 2 Grain)'}
          onClick={() => setBuildMode(buildMode === 'city' ? 'none' : 'city')}
        >
          <Castle size={13} aria-hidden="true" />
          <span>City ({remCities})</span>
        </button>
        <button
          type="button"
          className="btn"
          style={{ padding: '7px 8px', fontSize: 14.5 }}
          disabled={!!devReason}
          title={devReason || 'Buy Dev Card (1 Ore, 1 Sheep, 1 Grain) — Shortcut: D'}
          onClick={() => wsClient.sendAction({ type: 'buyDevCard' })}
        >
          <ScrollText size={13} aria-hidden="true" />
          <span>Dev Card</span>
        </button>
      </div>

      {/* End Turn / Pass SBP */}
      {(isMyMain || isMySbp) && (
        <div style={{ display: 'flex', gap: 6 }}>
          {isMyMain && (
            <button
              type="button"
              className="btn btn-success"
              style={{ flex: 1, padding: '8px 10px', fontSize: 15 }}
              onClick={() => wsClient.sendAction({ type: 'endTurn' })}
              title="Shortcut: Space"
            >
              <span>End Turn</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
          {isMySbp && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1, padding: '8px 10px', fontSize: 15 }}
              onClick={() => wsClient.sendAction({ type: 'passSbp' })}
              title="Shortcut: Space"
            >
              <span>Pass SBP</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
});
