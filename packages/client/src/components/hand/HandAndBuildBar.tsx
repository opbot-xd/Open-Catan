import React from 'react';
import {
  BUILDING_COSTS,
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

interface HandAndBuildBarProps {
  gameState: ClientGameState;
  selfId: string;
}

const DEV_LABELS: Record<DevCardType, string> = {
  knight: 'Knight',
  vp: 'Victory Pt',
  roadBuilding: 'Road Bldg',
  yearOfPlenty: 'Year Plenty',
  monopoly: 'Monopoly',
};

export const HandAndBuildBar: React.FC<HandAndBuildBarProps> = ({ gameState, selfId }) => {
  const buildMode = useGameStore((s) => s.buildMode);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  const setDevModal = useGameStore((s) => s.setDevModal);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);

  const self = gameState.self;
  if (!self) return null;

  const activeId =
    gameState.phase === 'sbp'
      ? gameState.sbpQueue[gameState.sbpIndex]
      : gameState.turnOrder[gameState.turnIndex];

  const isMyMain = gameState.phase === 'main' && activeId === selfId;
  const isMySbp = gameState.phase === 'sbp' && activeId === selfId;
  const canBuildPhase = isMyMain || isMySbp;

  // Build synthetic state for legal placement counts
  const synthPlayers: Record<string, any> = {};
  for (const [id, p] of Object.entries(gameState.players)) {
    synthPlayers[id] = {
      ...p,
      resources: id === selfId ? self.resources : { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 },
      devCards: [],
      pendingClaims: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 },
      pendingClaimSources: {},
    };
  }
  const synthState: any = { ...gameState, players: synthPlayers, devDeck: [] };

  const legalRoadsCount = canBuildPhase ? getLegalRoadEdges(synthState, selfId).length : 0;
  const legalSetsCount = canBuildPhase ? getLegalSettlementVertices(synthState, selfId, false).length : 0;
  const legalCitiesCount = canBuildPhase ? getLegalCityVertices(synthState, selfId).length : 0;

  const remRoads = PIECE_LIMITS.roads - self.pieces.roads.length;
  const remSets = PIECE_LIMITS.settlements - self.pieces.settlements.length;
  const remCities = PIECE_LIMITS.cities - self.pieces.cities.length;

  const roadReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : remRoads <= 0
      ? 'No roads left'
      : !hasResources(self.resources, BUILDING_COSTS.road)
        ? 'Need 1 Lumber + 1 Brick'
        : legalRoadsCount === 0
          ? 'No legal connected edges'
          : '';

  const setReason = !canBuildPhase
    ? 'Wait for your turn / SBP window'
    : remSets <= 0
      ? 'No settlements left'
      : !hasResources(self.resources, BUILDING_COSTS.settlement)
        ? 'Need 1 Lumber + 1 Brick + 1 Wool + 1 Grain'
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
        ? 'Need 1 Ore + 1 Wool + 1 Grain'
        : '';

  const totalPending = diceVisualSettled
    ? RESOURCES.reduce((sum, r) => sum + (self.pendingClaims[r] ?? 0), 0)
    : 0;

  // Group dev cards by type & playable vs new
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
      className="game-hand wood-panel"
      style={{
        padding: '8px 12px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      {/* Left: Fanned Resource Cards */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {RESOURCES.map((r) => {
          const count = self.resources[r];
          return (
            <div
              key={r}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                opacity: count > 0 ? 1 : 0.4,
                transition: 'transform 0.15s ease',
              }}
              title={`${r}: ${count}`}
            >
              <img
                src={assetManager.getUrl(`card_${r}`)}
                alt={r}
                style={{
                  width: 52,
                  height: 74,
                  objectFit: 'cover',
                  borderRadius: 6,
                  border: '1px solid rgba(255,255,255,0.25)',
                }}
              />
              <span
                style={{
                  position: 'absolute',
                  top: -6,
                  right: -6,
                  minWidth: 20,
                  height: 20,
                  borderRadius: 999,
                  background: count > 0 ? '#eab308' : '#334155',
                  color: count > 0 ? '#1c1308' : '#e2e8f0',
                  fontSize: 11,
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 5px',
                }}
              >
                {count}
              </span>
            </div>
          );
        })}

        {/* Dev Cards */}
        {self.devCards.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              paddingLeft: 10,
              borderLeft: '1px solid rgba(212, 168, 92, 0.25)',
              maxWidth: 260,
              overflowX: 'auto',
            }}
          >
            {self.devCards.map((c) => {
              const isNew = c.boughtTurn >= gameState.turnNumber;
              const playable = c.type !== 'vp' && !isNew && canPlayDevPhase;
              return (
                <button
                  key={c.id}
                  type="button"
                  disabled={!playable}
                  onClick={() => playable && playDev(c.type)}
                  style={{
                    position: 'relative',
                    padding: 0,
                    background: 'none',
                    border: playable ? '2px solid #fde047' : '1px solid rgba(255,255,255,0.2)',
                    borderRadius: 6,
                    cursor: playable ? 'pointer' : 'default',
                    flexShrink: 0,
                  }}
                  title={
                    c.type === 'vp'
                      ? 'Victory Point (counted automatically)'
                      : isNew
                        ? 'Bought this turn — playable next turn'
                        : playable
                          ? `Click to play ${DEV_LABELS[c.type]}`
                          : DEV_LABELS[c.type]
                  }
                >
                  <img
                    src={assetManager.getUrl(`dev_${c.type}`)}
                    alt={c.type}
                    style={{ width: 42, height: 60, objectFit: 'cover', borderRadius: 5, display: 'block' }}
                  />
                  {isNew && (
                    <span
                      style={{
                        position: 'absolute',
                        bottom: 2,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        background: '#991b1b',
                        color: '#fff',
                        fontSize: 9,
                        fontWeight: 800,
                        padding: '1px 4px',
                        borderRadius: 4,
                      }}
                    >
                      NEW
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Build Bar & Turn Actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {totalPending > 0 && (
          <button
            className="btn btn-primary pulse-glow"
            onClick={() => wsClient.sendAction({ type: 'claimAll' })}
          >
            Collect All (+{totalPending})
          </button>
        )}

        <button
          className={`btn ${buildMode === 'road' ? 'btn-primary' : ''}`}
          disabled={!!roadReason}
          title={roadReason || 'Build Road (1 Lumber, 1 Brick)'}
          onClick={() => setBuildMode(buildMode === 'road' ? 'none' : 'road')}
        >
          🛣️ Road ({remRoads})
        </button>

        <button
          className={`btn ${buildMode === 'settlement' ? 'btn-primary' : ''}`}
          disabled={!!setReason}
          title={setReason || 'Build Settlement (1 Lumber, 1 Brick, 1 Wool, 1 Grain)'}
          onClick={() => setBuildMode(buildMode === 'settlement' ? 'none' : 'settlement')}
        >
          🏠 Settlement ({remSets})
        </button>

        <button
          className={`btn ${buildMode === 'city' ? 'btn-primary' : ''}`}
          disabled={!!cityReason}
          title={cityReason || 'Upgrade to City (3 Ore, 2 Grain)'}
          onClick={() => setBuildMode(buildMode === 'city' ? 'none' : 'city')}
        >
          🏰 City ({remCities})
        </button>

        <button
          className="btn"
          disabled={!!devReason}
          title={devReason || 'Buy Dev Card (1 Ore, 1 Wool, 1 Grain) — Shortcut: D'}
          onClick={() => wsClient.sendAction({ type: 'buyDevCard' })}
        >
          📜 Dev Card
        </button>

        {isMyMain && (
          <button
            className="btn btn-success"
            onClick={() => wsClient.sendAction({ type: 'endTurn' })}
            title="Shortcut: Space"
          >
            End Turn →
          </button>
        )}

        {isMySbp && (
          <button
            className="btn btn-primary"
            onClick={() => wsClient.sendAction({ type: 'passSbp' })}
            title="Shortcut: Space"
          >
            Pass SBP →
          </button>
        )}
      </div>
    </div>
  );
};
