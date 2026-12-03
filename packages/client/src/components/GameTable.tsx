import React, { useEffect, useState } from 'react';
import { computePlayerLongestRoad, type PublicPlayerState } from '@catan/shared';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import { CatanBoard, COLOR_HEX } from './board/CatanBoard.js';
import { DiceTray3D } from './dice/DiceTray3D.js';
import { BankPanel } from './dock/BankPanel.js';
import { FlyingCardsLayer } from './hand/FlyingCardsLayer.js';
import { HandAndBuildBar } from './hand/HandAndBuildBar.js';
import { DiscardModal } from './modals/DiscardModal.js';
import { StealModal } from './modals/StealModal.js';

export const GameTable: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const turnOrderRevealUntil = useGameStore((s) => s.turnOrderRevealUntil);
  const rttMs = useGameStore((s) => s.rttMs);
  const turnDeadline = useGameStore((s) => s.turnDeadline);
  const sbpDeadline = useGameStore((s) => s.sbpDeadline);
  const dockTab = useGameStore((s) => s.dockTab);
  const setDockTab = useGameStore((s) => s.setDockTab);
  const uiSettings = useGameStore((s) => s.uiSettings);
  const updateUiSettings = useGameStore((s) => s.updateUiSettings);
  const speakingPeers = useGameStore((s) => s.speakingPeers);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);

  const [showSettings, setShowSettings] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  if (!gameState || !selfId) return null;

  const activeId =
    gameState.phase === 'setup' && gameState.setup
      ? gameState.turnOrder[gameState.setup.orderIndex]
      : gameState.phase === 'sbp'
        ? gameState.sbpQueue[gameState.sbpIndex]
        : gameState.turnOrder[gameState.turnIndex];

  const activePlayer = activeId ? gameState.players[activeId] : null;
  const isMe = activeId === selfId;
  const showTurnReveal = turnOrderRevealUntil > now;

  const canRoll = gameState.phase === 'roll' && isMe;
  const self = gameState.self;
  const canPlayKnightPreRoll =
    canRoll &&
    !!self &&
    !self.playedDevThisTurn &&
    self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < gameState.turnNumber);

  const myDiscardRequired = gameState.phase === 'discard' ? gameState.discardRequired[selfId] ?? 0 : 0;

  // Build synthetic players for road length display on chips
  const computePublicVP = (p: PublicPlayerState) => {
    let vp = p.pieces.settlements.length + p.pieces.cities.length * 2;
    if (gameState.longestRoadHolder === p.id) vp += 2;
    if (gameState.largestArmyHolder === p.id) vp += 2;
    return vp;
  };

  const deadline = gameState.phase === 'sbp' ? sbpDeadline : turnDeadline;
  const remainingSec = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;

  return (
    <div className="game-shell">
      <FlyingCardsLayer />

      {/* Top Turn-Order Ribbon */}
      <div
        className="game-top wood-panel"
        style={{
          padding: '6px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          position: 'relative',
          zIndex: 50,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
          {gameState.turnOrder.map((pId) => {
            const p = gameState.players[pId];
            if (!p) return null;
            const pal = COLOR_HEX[p.color];
            const isAct = pId === activeId;
            const speaking = !!speakingPeers[pId];
            const roadLen = computePlayerLongestRoad(
              gameState.board,
              Object.fromEntries(
                Object.entries(gameState.players).map(([k, v]) => [k, v as any]),
              ),
              pId,
            );
            const hasPendingClaims = p.pendingClaimCount > 0 && (pId !== selfId || diceVisualSettled);

            return (
              <div
                key={pId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: isAct ? '6px 12px' : '4px 9px',
                  borderRadius: 10,
                  border: `2px solid ${isAct ? '#fde047' : 'rgba(255,255,255,0.1)'}`,
                  background: isAct ? 'rgba(234, 179, 8, 0.16)' : 'rgba(0,0,0,0.28)',
                  transform: isAct ? 'scale(1.03)' : 'scale(1)',
                  transition: 'transform 0.15s ease, border-color 0.15s ease',
                }}
              >
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    background: pal.fill,
                    border: `2px solid ${pal.stroke}`,
                    boxShadow: speaking ? '0 0 0 3px #22c55e' : undefined,
                  }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {pId === selfId && editingName ? (
                      <input
                        className="input"
                        style={{ padding: '1px 4px', width: 90, fontSize: 12 }}
                        defaultValue={p.name}
                        autoFocus
                        maxLength={24}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== p.name) wsClient.send({ type: 'setName', name: v });
                          setEditingName(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        }}
                      />
                    ) : (
                      <span
                        style={{ fontWeight: 700, fontSize: 12, cursor: pId === selfId ? 'pointer' : undefined }}
                        onClick={() => pId === selfId && setEditingName(true)}
                        title={pId === selfId ? 'Click to rename' : undefined}
                      >
                        {p.name}
                      </span>
                    )}
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: p.connected ? '#22c55e' : '#ef4444',
                      }}
                      title={p.connected ? 'Online' : 'Disconnected'}
                    />
                    {hasPendingClaims && (
                      <span
                        title={`${p.name} has ${p.pendingClaimCount} unclaimed resources`}
                        style={{
                          background: '#eab308',
                          color: '#1c1308',
                          borderRadius: 999,
                          fontSize: 9,
                          fontWeight: 900,
                          padding: '1px 5px',
                        }}
                      >
                        +{p.pendingClaimCount}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, fontSize: 10, color: 'var(--text-muted)' }}>
                    <span title="Public VP">★{computePublicVP(p)}</span>
                    <span title="Resource cards">🃏{p.resourceCount}</span>
                    <span title="Dev cards">📜{p.devCardCount}</span>
                    <span title="Played Knights">⚔️{p.playedKnights}</span>
                    <span title="Longest Road">🛣️{roadLen}</span>
                    {gameState.longestRoadHolder === pId && <span title="Longest Road (2 VP)">🏆LR</span>}
                    {gameState.largestArmyHolder === pId && <span title="Largest Army (2 VP)">🛡️LA</span>}
                  </div>
                </div>
                {isAct && remainingSec !== null && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: remainingSec <= 10 ? '#f87171' : '#fde047',
                    }}
                  >
                    {remainingSec}s
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {rttMs !== null && (
            <span style={{ fontSize: 11, color: rttMs < 80 ? '#4ade80' : '#facc15' }}>
              {rttMs} ms
            </span>
          )}
          <button className="btn" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => setShowSettings((s) => !s)}>
            ⚙️
          </button>
        </div>

        {showSettings && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 52,
              right: 12,
              width: 260,
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              zIndex: 90,
              fontSize: 12,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--parchment)' }}>Table Settings</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={uiSettings.confirmCitiesAndRoads}
                onChange={(e) => updateUiSettings({ confirmCitiesAndRoads: e.target.checked })}
              />
              Confirm cities & Road Building
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={uiSettings.holdToShakeDice}
                onChange={(e) => updateUiSettings({ holdToShakeDice: e.target.checked })}
              />
              Hold button to shake dice
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={uiSettings.colorblindMode}
                onChange={(e) => updateUiSettings({ colorblindMode: e.target.checked })}
              />
              Colorblind piece symbols
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={uiSettings.highContrast}
                onChange={(e) => updateUiSettings({ highContrast: e.target.checked })}
              />
              High contrast UI
            </label>
          </div>
        )}
      </div>

      {/* Center Interactive Board */}
      <div className="game-board-area">
        <CatanBoard gameState={gameState} selfId={selfId} />

        {/* Phase Banners */}
        {gameState.phase === 'setup' && gameState.setup && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              padding: '8px 14px',
              fontSize: 13,
              fontWeight: 600,
              borderColor: isMe ? 'var(--gold)' : undefined,
            }}
          >
            {isMe
              ? `Your Setup (Round ${gameState.setup.round}): Place a ${gameState.setup.step}`
              : `Waiting for ${activePlayer?.name ?? 'player'} to place ${gameState.setup.step}…`}
          </div>
        )}

        {gameState.phase === 'robber_move' && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '8px 16px',
              fontSize: 13,
              fontWeight: 700,
              borderColor: '#ef4444',
              color: '#fecaca',
            }}
          >
            {isMe
              ? 'Click any other hex to move the Robber!'
              : `${activePlayer?.name ?? 'Player'} is moving the Robber…`}
          </div>
        )}

        {gameState.phase === 'road_building' && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '8px 16px',
              fontSize: 13,
              fontWeight: 700,
              borderColor: 'var(--gold)',
            }}
          >
            {isMe
              ? `Road Building: Place ${gameState.roadBuildingRemaining} free road(s)`
              : `${activePlayer?.name ?? 'Player'} is placing free roads…`}
          </div>
        )}

        {gameState.phase === 'robber_steal' && isMe && <StealModal gameState={gameState} />}

        {showTurnReveal && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              bottom: 16,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '10px 18px',
              fontSize: 14,
              fontWeight: 700,
              borderColor: 'var(--gold)',
            }}
          >
            Turn Order: {gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}
          </div>
        )}

        {/* Left-bottom 3D Dice Tray */}
        <DiceTray3D
          canRoll={canRoll}
          canPlayKnightPreRoll={canPlayKnightPreRoll}
          hasPendingClaims={(gameState.players[selfId]?.pendingClaimCount ?? 0) > 0}
        />
      </div>

      {/* Bottom Hand & Build Bar */}
      <HandAndBuildBar gameState={gameState} selfId={selfId} />

      {/* Right Dock */}
      <div className="game-dock wood-panel">
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
            padding: 6,
            gap: 4,
          }}
        >
          {(['bank', 'trade', 'log', 'chat', 'voice'] as const).map((tab) => (
            <button
              key={tab}
              className={`btn ${dockTab === tab ? 'btn-primary' : ''}`}
              style={{ flex: 1, padding: '5px 4px', fontSize: 11, textTransform: 'capitalize' }}
              onClick={() => setDockTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          {dockTab === 'bank' && <BankPanel gameState={gameState} />}
          {dockTab !== 'bank' && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {dockTab.toUpperCase()} panel coming in the next milestone!
            </div>
          )}
        </div>
      </div>

      {/* Discard Modal */}
      {myDiscardRequired > 0 && self && (
        <DiscardModal required={myDiscardRequired} hand={self.resources} />
      )}
    </div>
  );
};
