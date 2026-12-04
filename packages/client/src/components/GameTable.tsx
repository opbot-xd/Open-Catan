import React, { useEffect, useState } from 'react';
import {
  canAffordAnySbpAction,
  computeTotalVP,
  RESOURCES,
  type PlayableDevCardType,
  type Resource,
} from '@catan/shared';
import { assetManager } from '../assets/assetManager.js';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import {
  isFullscreenSupported,
  isInFullscreen,
  requestAppFullscreen,
  subscribeFullscreen,
  toggleAppFullscreen,
} from '../utils/fullscreen.js';
import { RESOURCE_LABEL } from '../utils/resourceLabels.js';
import { CatanBoard, COLOR_HEX } from './board/CatanBoard.js';
import { BankPanel } from './dock/BankPanel.js';
import { TradePanel } from './dock/TradePanel.js';
import { FlyingCardsLayer } from './hand/FlyingCardsLayer.js';
import { HandAndBuildBar } from './hand/HandAndBuildBar.js';
import { DevCardModals } from './modals/DevCardModals.js';
import { DiscardModal } from './modals/DiscardModal.js';
import { GameOverModal } from './modals/GameOverModal.js';
import { StealModal } from './modals/StealModal.js';

const DiceTray3D = React.lazy(() => import('./dice/DiceTray3D.js'));

const PLAYED_DEV_META: Array<{ type: PlayableDevCardType; label: string; short: string }> = [
  { type: 'knight', label: 'Knight', short: 'Knight' },
  { type: 'roadBuilding', label: 'Road Building', short: 'Road Bldg' },
  { type: 'yearOfPlenty', label: 'Year of Plenty', short: 'Yr Plenty' },
  { type: 'monopoly', label: 'Monopoly', short: 'Monopoly' },
];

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
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const orderRollWinner = useGameStore((s) => s.orderRollWinner);
  const turnCollections = useGameStore((s) => s.turnCollections);
  const turnActions = useGameStore((s) => s.turnActions);
  const bankTradeAnnouncement = useGameStore((s) => s.bankTradeAnnouncement);
  const clearBankTradeAnnouncement = useGameStore((s) => s.clearBankTradeAnnouncement);
  const stealReveal = useGameStore((s) => s.stealReveal);
  const clearStealReveal = useGameStore((s) => s.clearStealReveal);

  const [showSettings, setShowSettings] = useState(false);
  const [showUsedDevs, setShowUsedDevs] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(() => isInFullscreen());
  const [fsPromptHandled, setFsPromptHandled] = useState(() => isInFullscreen());

  const hasDisconnected = gameState
    ? Object.values(gameState.players).some((p) => !p.connected)
    : false;
  const needsClockTick =
    turnDeadline !== null ||
    sbpDeadline !== null ||
    turnOrderRevealUntil > now ||
    hasDisconnected;

  useEffect(() => {
    if (!needsClockTick) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [needsClockTick]);

  useEffect(() => {
    return subscribeFullscreen((active) => {
      setIsFullscreen(active);
      if (active) setFsPromptHandled(true);
    });
  }, []);

  useEffect(() => {
    if (!stealReveal) return;
    const isParty = selfId === stealReveal.thiefId || selfId === stealReveal.victimId;
    const t = window.setTimeout(() => clearStealReveal(), isParty ? 5500 : 4000);
    return () => window.clearTimeout(t);
  }, [stealReveal, selfId, clearStealReveal]);

  useEffect(() => {
    if (!bankTradeAnnouncement) return;
    const t = window.setTimeout(() => clearBankTradeAnnouncement(), 4500);
    return () => window.clearTimeout(t);
  }, [bankTradeAnnouncement, clearBankTradeAnnouncement]);

  const activeId = gameState
    ? gameState.phase === 'order_roll' && gameState.orderRoll
      ? gameState.orderRoll.contenders[gameState.orderRoll.rollerIndex]
      : gameState.phase === 'setup' && gameState.setup
        ? gameState.turnOrder[gameState.setup.orderIndex]
        : gameState.phase === 'sbp' || gameState.returnPhase === 'sbp'
          ? gameState.sbpQueue[gameState.sbpIndex]
          : gameState.turnOrder[gameState.turnIndex]
    : undefined;
  const isMe = !!selfId && activeId === selfId;
  const incomingOfferCount =
    gameState && selfId
      ? gameState.tradeOffers.filter(
          (o) =>
            o.fromPlayerId !== selfId &&
            (!o.toPlayerIds || o.toPlayerIds.includes(selfId)) &&
            !o.declinedBy.includes(selfId),
        ).length
      : 0;
  const canTradeTurn = !!gameState && gameState.phase === 'main' && isMe;
  const canBankTurn =
    !!gameState &&
    ((gameState.phase === 'main' && isMe) ||
      (gameState.phase === 'sbp' && isMe && gameState.settings.sbpAllowMaritime));
  const tradeTabEnabled = canTradeTurn || incomingOfferCount > 0;
  const bankTabEnabled = canBankTurn;

  useEffect(() => {
    if (incomingOfferCount > 0 && dockTab !== 'trade' && !canTradeTurn) {
      setDockTab('trade');
    } else if (!tradeTabEnabled && bankTabEnabled && dockTab === 'trade') {
      setDockTab('bank');
    }
  }, [incomingOfferCount, canTradeTurn, tradeTabEnabled, bankTabEnabled, dockTab, setDockTab]);

  if (!gameState || !selfId) return null;

  const activePlayer = activeId ? gameState.players[activeId] : null;
  const showTurnReveal = turnOrderRevealUntil > now;

  const canRoll = (gameState.phase === 'roll' || gameState.phase === 'order_roll') && isMe;
  const self = gameState.self;
  const canPlayKnightPreRoll =
    gameState.phase === 'roll' &&
    isMe &&
    !!self &&
    !self.playedDevThisTurn &&
    self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < gameState.turnNumber);

  const myDiscardRequired = gameState.phase === 'discard' ? gameState.discardRequired[selfId] ?? 0 : 0;

  // Own total VP (only shown for yourself; opponent VP & card counts remain hidden)
  const myTotalVP = self
    ? computeTotalVP({ ...gameState, players: { [selfId]: self } } as any, selfId)
    : 0;

  const deadline = gameState.phase === 'sbp' ? sbpDeadline : turnDeadline;
  const remainingSec = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;

  const disconnectedPlayers = Object.values(gameState.players).filter((p) => !p.connected);
  const activeDisconnectedSec =
    activePlayer && !activePlayer.connected && activePlayer.disconnectedAt
      ? Math.floor((now - activePlayer.disconnectedAt) / 1000)
      : 0;

  let sbpNoBuildsNudge = false;
  if (gameState.phase === 'sbp' && isMe && self) {
    const synthPlayers: Record<string, any> = {};
    for (const [k, v] of Object.entries(gameState.players)) {
      synthPlayers[k] = k === selfId ? self : { ...v, resources: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 }, devCards: [] };
    }
    const synthState: any = { ...gameState, players: synthPlayers, devDeck: new Array(gameState.devDeckCount).fill('knight') };
    const hasPending = (gameState.players[selfId]?.pendingClaimCount ?? 0) > 0;
    sbpNoBuildsNudge = !hasPending && !canAffordAnySbpAction(synthState, selfId);
  }

  const collectedEntries = gameState.turnOrder
    .map((pId) => {
      const player = gameState.players[pId];
      const col = turnCollections[pId];
      if (!player || !col) return null;
      const items = RESOURCES.filter((r) => (col[r] ?? 0) > 0).map(
        (r) => `+${col[r]} ${RESOURCE_LABEL[r]}`,
      );
      if (items.length === 0) return null;
      return { playerId: pId, player, summary: items.join(', ') };
    })
    .filter((x): x is { playerId: string; player: (typeof gameState.players)[string]; summary: string } => x !== null);

  const actionEntries = gameState.turnOrder
    .map((pId) => {
      const player = gameState.players[pId];
      const act = turnActions[pId];
      if (!player || !act) return null;
      const parts: string[] = [];
      if (act.roads > 0) parts.push(act.roads === 1 ? '1 Road' : `${act.roads} Roads`);
      if (act.settlements > 0)
        parts.push(act.settlements === 1 ? '1 Settlement' : `${act.settlements} Settlements`);
      if (act.cities > 0) parts.push(act.cities === 1 ? '1 City' : `${act.cities} Cities`);
      if (act.devBought > 0)
        parts.push(act.devBought === 1 ? 'Bought Dev Card' : `Bought ${act.devBought} Dev Cards`);
      parts.push(...act.devPlayed);
      if (parts.length === 0) return null;
      return { playerId: pId, player, summary: parts.join(', ') };
    })
    .filter((x): x is { playerId: string; player: (typeof gameState.players)[string]; summary: string } => x !== null);

  const largestArmyHolderPlayer = gameState.largestArmyHolder
    ? gameState.players[gameState.largestArmyHolder]
    : null;
  const longestRoadHolderPlayer = gameState.longestRoadHolder
    ? gameState.players[gameState.longestRoadHolder]
    : null;
  const totalUsedDevsAcrossTable = gameState.turnOrder.reduce((sum, pId) => {
    const used = gameState.players[pId]?.playedDevCards;
    if (!used) return sum;
    return sum + used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly;
  }, 0);

  return (
    <div className="game-shell">
      <FlyingCardsLayer />
      <DevCardModals gameState={gameState} />
      <GameOverModal gameState={gameState} />

      {/* Full-Height Interactive Board */}
      <div className="game-board-area">
        <CatanBoard gameState={gameState} selfId={selfId} />

        {/* Disconnect Banner */}
        {disconnectedPlayers.length > 0 && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              bottom: 12,
              right: 12,
              padding: '8px 12px',
              borderColor: '#ef4444',
              fontSize: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              zIndex: 35,
            }}
          >
            {disconnectedPlayers.map((dp) => {
              const sec = dp.disconnectedAt ? Math.floor((now - dp.disconnectedAt) / 1000) : 0;
              return (
                <div key={dp.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: '#fecaca' }}>
                    ⚠️ {dp.name} disconnected ({sec}s)
                  </span>
                  {dp.id === activeId && activeDisconnectedSec >= 60 && (
                    <button
                      className="btn btn-danger"
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={() => wsClient.send({ type: 'skipTurn' })}
                    >
                      Skip their turn
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Top-Left Players & Turn Box */}
        <div
          className="wood-panel"
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            width: 274,
            padding: '9px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            zIndex: 25,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              paddingBottom: 4,
              borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--parchment)' }}>
              Players
            </span>
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                color: isMe ? '#fde047' : 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {gameState.phase === 'gameover'
                ? 'Game Over'
                : `${isMe ? 'Your Turn' : activePlayer?.name ?? 'Turn'}${remainingSec !== null ? ` · ${remainingSec}s` : ''}`}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {gameState.turnOrder.map((pId) => {
              const p = gameState.players[pId];
              if (!p) return null;
              const pal = COLOR_HEX[p.color];
              const isAct = pId === activeId;
              const publicVP =
                p.pieces.settlements.length +
                p.pieces.cities.length * 2 +
                (gameState.longestRoadHolder === pId ? 2 : 0) +
                (gameState.largestArmyHolder === pId ? 2 : 0);
              const myHiddenVP = pId === selfId ? Math.max(0, myTotalVP - publicVP) : 0;

              return (
                <div
                  key={pId}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '5px 9px',
                    borderRadius: 7,
                    border: `1.5px solid ${isAct ? '#fde047' : 'rgba(255,255,255,0.08)'}`,
                    background: isAct ? 'rgba(234, 179, 8, 0.16)' : 'rgba(0,0,0,0.22)',
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        width: 11,
                        height: 11,
                        borderRadius: '50%',
                        background: pal.fill,
                        border: `1.5px solid ${pal.stroke}`,
                        flexShrink: 0,
                      }}
                    />
                    {pId === selfId && editingName ? (
                      <input
                        className="input"
                        style={{ padding: '1px 4px', width: 100, fontSize: 12 }}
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
                        style={{
                          fontWeight: isAct || pId === selfId ? 700 : 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          cursor: pId === selfId ? 'pointer' : undefined,
                        }}
                        onClick={() => pId === selfId && setEditingName(true)}
                        title={pId === selfId ? 'Click to rename' : undefined}
                      >
                        {p.name}{pId === selfId ? ' (You)' : ''}
                      </span>
                    )}
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: p.connected ? '#22c55e' : '#ef4444',
                        flexShrink: 0,
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, flexShrink: 0 }}>
                    <span
                      style={{ color: '#fde047', fontWeight: 800 }}
                      title={
                        pId === selfId && myHiddenVP > 0
                          ? `Public VP: ${publicVP} (+${myHiddenVP} hidden VP cards)`
                          : 'Public Victory Points (excludes hidden dev card VPs)'
                      }
                    >
                      ★{publicVP}
                      {pId === selfId && myHiddenVP > 0 ? `+${myHiddenVP}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowUsedDevs((v) => !v)}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        color: '#cbd5e1',
                        fontWeight: 700,
                        fontSize: 'inherit',
                      }}
                      title={(() => {
                        const usedSummary = PLAYED_DEV_META.filter(
                          (m) => (p.playedDevCards?.[m.type] ?? 0) > 0,
                        )
                          .map((m) => `${m.label} ×${p.playedDevCards[m.type]}`)
                          .join(', ');
                        return `Held: ${p.devCardCount} · Used: ${usedSummary || 'none'} (click to view all)`;
                      })()}
                    >
                      📜{p.devCardCount}
                    </button>
                    {gameState.longestRoadHolder === pId && <span title="Longest Road">🏆LR</span>}
                    {gameState.largestArmyHolder === pId && <span title="Largest Army">🛡️LA</span>}
                    {isAct && remainingSec !== null && (
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 800,
                          color: remainingSec <= 10 ? '#f87171' : '#fde047',
                        }}
                      >
                        {remainingSec}s
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Largest Army & Longest Road Summary */}
          <div
            style={{
              marginTop: 2,
              paddingTop: 6,
              borderTop: '1px solid rgba(212, 168, 92, 0.22)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>🛡️ Largest Army</span>
              {largestArmyHolderPlayer ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#fde047' }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: COLOR_HEX[largestArmyHolderPlayer.color].fill,
                      border: `1px solid ${COLOR_HEX[largestArmyHolderPlayer.color].stroke}`,
                    }}
                  />
                  <span>
                    {largestArmyHolderPlayer.name} ({gameState.largestArmyCount})
                  </span>
                </span>
              ) : (
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>N/A</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>🏆 Longest Road</span>
              {longestRoadHolderPlayer ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#fde047' }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: COLOR_HEX[longestRoadHolderPlayer.color].fill,
                      border: `1px solid ${COLOR_HEX[longestRoadHolderPlayer.color].stroke}`,
                    }}
                  />
                  <span>
                    {longestRoadHolderPlayer.name} ({gameState.longestRoadLength})
                  </span>
                </span>
              ) : (
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>N/A</span>
              )}
            </div>
            <button
              type="button"
              className={`btn ${showUsedDevs ? 'btn-primary' : ''}`}
              style={{
                marginTop: 4,
                padding: '4px 8px',
                fontSize: 11.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
              }}
              onClick={() => setShowUsedDevs((v) => !v)}
              title="View all played Development Cards per player (Victory Points stay hidden)"
            >
              <span>📜 Used Dev Cards</span>
              <span style={{ fontWeight: 800 }}>
                {totalUsedDevsAcrossTable} {showUsedDevs ? '◂' : '▸'}
              </span>
            </button>
          </div>

          {showUsedDevs && (
            <div
              className="wood-panel"
              style={{
                position: 'absolute',
                top: 0,
                left: '100%',
                marginLeft: 8,
                width: 310,
                maxHeight: '72vh',
                overflowY: 'auto',
                padding: '10px 12px',
                zIndex: 45,
                boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingBottom: 5,
                  borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--parchment)' }}>
                    📜 Used Dev Cards
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Played across the game (Victory Points stay hidden)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowUsedDevs(false)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontSize: 14,
                    lineHeight: 1,
                    padding: '2px 4px',
                  }}
                  title="Close"
                >
                  ✕
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {gameState.turnOrder.map((pId) => {
                  const p = gameState.players[pId];
                  if (!p) return null;
                  const pal = COLOR_HEX[p.color];
                  const used = p.playedDevCards;
                  const pTotal = used
                    ? used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly
                    : 0;
                  return (
                    <div
                      key={pId}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 7,
                        background: 'rgba(0,0,0,0.25)',
                        border: '1px solid rgba(255,255,255,0.08)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          fontSize: 12,
                        }}
                      >
                        <span
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontWeight: 700,
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: '50%',
                              background: pal.fill,
                              border: `1.5px solid ${pal.stroke}`,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {p.name}
                            {pId === selfId ? ' (You)' : ''}
                          </span>
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: pTotal > 0 ? '#fde047' : 'var(--text-muted)',
                            flexShrink: 0,
                          }}
                        >
                          {pTotal > 0 ? `${pTotal} used` : '0'}
                        </span>
                      </div>
                      {pTotal > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {PLAYED_DEV_META.map((m) => {
                            const count = used?.[m.type] ?? 0;
                            if (count <= 0) return null;
                            return (
                              <span
                                key={m.type}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  padding: '2px 7px',
                                  borderRadius: 6,
                                  background: 'rgba(255,255,255,0.06)',
                                  border: '1px solid rgba(255,255,255,0.12)',
                                  fontSize: 11.5,
                                }}
                                title={`${m.label}: used ${count}`}
                              >
                                <img
                                  src={assetManager.getUrl(`dev_${m.type}`)}
                                  alt={m.label}
                                  style={{
                                    width: 15,
                                    height: 21,
                                    objectFit: 'cover',
                                    borderRadius: 2,
                                  }}
                                />
                                <span>{m.short}</span>
                                <strong style={{ color: '#fde047' }}>×{count}</strong>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>None yet</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Phase Banners */}
        {gameState.phase === 'order_roll' && gameState.orderRoll && (() => {
          const orderRoll = gameState.orderRoll;
          const maxSoFar = Math.max(
            0,
            ...orderRoll.contenders.map((cId) => orderRoll.rolls[cId]?.total ?? 0),
          );
          return (
            <div
              className="wood-panel"
              style={{
                position: 'absolute',
                top: 12,
                left: '50%',
                transform: 'translateX(-50%)',
                minWidth: 320,
                maxWidth: 460,
                padding: '12px 16px',
                borderColor: isMe ? 'var(--gold)' : undefined,
                boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
                zIndex: 35,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--parchment)' }}>
                  {orderRoll.round === 1
                    ? '🎲 Roll for Turn Order'
                    : `🎲 Tie-Breaker Roll (Round ${orderRoll.round})`}
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
                  Highest goes 1st
                </span>
              </div>

              {orderRoll.lastTiedTotal !== null && (
                <div style={{ fontSize: 12, fontWeight: 700, color: '#fde047' }}>
                  Tied at {orderRoll.lastTiedTotal} — re-roll to break the tie!
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12.5,
                }}
              >
                <span style={{ color: isMe ? '#fde047' : 'var(--text-main)', fontWeight: 700 }}>
                  {isMe
                    ? 'Your turn to roll!'
                    : `Waiting for ${activePlayer?.name ?? 'player'} to roll…`}
                </span>
                {isMe && (
                  <button
                    type="button"
                    className="btn btn-primary pulse-glow"
                    style={{ padding: '5px 12px', fontSize: 12.5 }}
                    onClick={() => wsClient.sendAction({ type: 'rollDice' })}
                  >
                    🎲 Roll Dice
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {orderRoll.contenders.map((cId) => {
                  const cp = gameState.players[cId];
                  if (!cp) return null;
                  const pal = COLOR_HEX[cp.color];
                  const entry = orderRoll.rolls[cId];
                  const isRoller = cId === activeId;
                  const isHigh = !!entry && entry.total === maxSoFar && maxSoFar > 0;
                  return (
                    <div
                      key={cId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '4px 8px',
                        borderRadius: 6,
                        border: `1px solid ${isRoller ? '#fde047' : 'rgba(255,255,255,0.08)'}`,
                        background: isRoller ? 'rgba(234, 179, 8, 0.14)' : 'rgba(0,0,0,0.22)',
                        fontSize: 12.5,
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <span
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: '50%',
                            background: pal.fill,
                            border: `1.5px solid ${pal.stroke}`,
                          }}
                        />
                        <span>
                          {cp.name}
                          {cId === selfId ? ' (You)' : ''}
                        </span>
                      </span>
                      <span
                        style={{
                          fontWeight: entry ? 800 : 600,
                          color: isHigh ? '#fde047' : entry ? '#e2e8f0' : 'var(--text-muted)',
                        }}
                      >
                        {entry
                          ? `${entry.d1} + ${entry.d2} = ${entry.total}`
                          : isRoller
                            ? 'Rolling…'
                            : 'Waiting'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Highest roll places first, then clockwise seat order.
              </div>
            </div>
          );
        })()}

        {gameState.phase === 'setup' && gameState.setup && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '8px 16px',
              fontSize: 13.5,
              fontWeight: 600,
              borderColor: isMe ? 'var(--gold)' : undefined,
              zIndex: 35,
            }}
          >
            {isMe
              ? `Your Setup (Round ${gameState.setup.round}): Place a ${gameState.setup.step}`
              : `Waiting for ${activePlayer?.name ?? 'player'} to place ${gameState.setup.step}…`}
          </div>
        )}

        {gameState.phase === 'sbp' && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '10px 18px',
              fontSize: 13,
              fontWeight: 700,
              borderColor: '#eab308',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              zIndex: 35,
            }}
          >
            <span>
              🏗️ Special Building Phase:{' '}
              <strong style={{ color: '#fde047' }}>
                {isMe ? 'YOUR WINDOW' : activePlayer?.name ?? 'Player'}
              </strong>
              {remainingSec !== null ? ` (${remainingSec}s)` : ''}
            </span>
            {sbpNoBuildsNudge && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                No builds possible — auto-skipping…
              </span>
            )}
            {isMe && (
              <button
                className="btn btn-primary"
                style={{ padding: '5px 12px', fontSize: 12 }}
                onClick={() => wsClient.sendAction({ type: 'passSbp' })}
              >
                Pass SBP →
              </button>
            )}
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

        {/* Robber Steal Card Reveal Banner (resource visible only to thief & victim) */}
        {stealReveal && (() => {
          const isThief = selfId === stealReveal.thiefId;
          const isVictim = selfId === stealReveal.victimId;
          const showCard = (isThief || isVictim) && !!stealReveal.resource;
          const thiefName = gameState.players[stealReveal.thiefId]?.name ?? 'Player';
          const victimName = gameState.players[stealReveal.victimId]?.name ?? 'Player';
          const res = stealReveal.resource;

          if (showCard && res) {
            return (
              <div
                className="wood-panel"
                style={{
                  position: 'absolute',
                  top: 64,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 70,
                  padding: '12px 16px',
                  borderColor: isVictim ? '#ef4444' : '#eab308',
                  boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  maxWidth: 'calc(100% - 40px)',
                }}
              >
                <div style={{ position: 'relative', flexShrink: 0 }}>
                  <img
                    src={assetManager.getUrl(`card_${res}`)}
                    alt={RESOURCE_LABEL[res]}
                    style={{
                      width: 44,
                      height: 62,
                      objectFit: 'cover',
                      borderRadius: 6,
                      border: '1px solid rgba(255,255,255,0.25)',
                      display: 'block',
                    }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      top: -6,
                      right: -6,
                      padding: '1px 6px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      color: '#fff',
                      background: isThief ? '#16a34a' : '#dc2626',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.55)',
                    }}
                  >
                    {isThief ? '+1' : '−1'}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 800,
                      color: isThief ? '#fde047' : '#fca5a5',
                    }}
                  >
                    {isThief
                      ? `You snatched 1 ${RESOURCE_LABEL[res]} from ${victimName}!`
                      : `${thiefName} snatched 1 ${RESOURCE_LABEL[res]} from you!`}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    🔒 Only visible to you and {isThief ? victimName : thiefName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearStealReveal}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontSize: 15,
                    lineHeight: 1,
                    padding: '2px 4px',
                    alignSelf: 'flex-start',
                  }}
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            );
          }

          return (
            <div
              className="wood-panel"
              style={{
                position: 'absolute',
                top: 64,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 70,
                padding: '8px 14px',
                borderColor: 'rgba(239, 68, 68, 0.55)',
                boxShadow: '0 6px 20px rgba(0,0,0,0.55)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 13,
                fontWeight: 700,
              }}
            >
              <span>
                🦹 {thiefName} stole 1 card from {victimName}.
              </span>
              <button
                type="button"
                onClick={clearStealReveal}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  fontSize: 14,
                  lineHeight: 1,
                  padding: '2px 4px',
                }}
                title="Dismiss"
              >
                ✕
              </button>
            </div>
          );
        })()}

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
            {orderRollWinner
              ? `🏆 ${gameState.players[orderRollWinner.winnerId]?.name ?? 'Player'} won the roll-off (${orderRollWinner.total})! Turn Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`
              : `Turn Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`}
          </div>
        )}

        {/* Bottom-Center Public Turn Announcements (Bank Trades, Builds/Dev Cards, Collected) */}
        {!showTurnReveal &&
          gameState.phase !== 'order_roll' &&
          gameState.phase !== 'setup' &&
          gameState.phase !== 'lobby' &&
          (bankTradeAnnouncement ||
            actionEntries.length > 0 ||
            (diceVisualSettled && collectedEntries.length > 0)) && (
            <div
              style={{
                position: 'absolute',
                bottom: 12,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 25,
                maxWidth: 'calc(100% - 520px)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                pointerEvents: 'none',
              }}
            >
              {bankTradeAnnouncement && (() => {
                const trader = gameState.players[bankTradeAnnouncement.playerId];
                if (!trader) return null;
                const source =
                  bankTradeAnnouncement.giveAmount === 2
                    ? '2:1 Port'
                    : bankTradeAnnouncement.giveAmount === 3
                      ? '3:1 Port'
                      : 'Bank';
                return (
                  <div
                    className="wood-panel"
                    style={{
                      padding: '7px 14px',
                      borderColor: 'rgba(234, 179, 8, 0.55)',
                      display: 'flex',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                      gap: 8,
                      fontSize: 13,
                    }}
                  >
                    <span style={{ fontWeight: 700, color: '#fde047' }}>Bank Trade:</span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(0, 0, 0, 0.3)',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: COLOR_HEX[trader.color].fill,
                          border: `1px solid ${COLOR_HEX[trader.color].stroke}`,
                        }}
                      />
                      <strong>{trader.name}:</strong>
                      <span style={{ color: '#e2e8f0' }}>
                        {bankTradeAnnouncement.giveAmount}{' '}
                        {RESOURCE_LABEL[bankTradeAnnouncement.giveResource]} → 1{' '}
                        {RESOURCE_LABEL[bankTradeAnnouncement.getResource]} ({source})
                      </span>
                    </span>
                  </div>
                );
              })()}

              {actionEntries.length > 0 && (
                <div
                  className="wood-panel"
                  style={{
                    padding: '7px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <span style={{ fontWeight: 700, color: '#fde047' }}>This Turn:</span>
                  {actionEntries.map(({ playerId, player, summary }) => (
                    <span
                      key={playerId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(0, 0, 0, 0.3)',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: COLOR_HEX[player.color].fill,
                          border: `1px solid ${COLOR_HEX[player.color].stroke}`,
                        }}
                      />
                      <strong>{player.name}:</strong>
                      <span style={{ color: '#e2e8f0' }}>{summary}</span>
                    </span>
                  ))}
                </div>
              )}

              {diceVisualSettled && collectedEntries.length > 0 && (
                <div
                  className="wood-panel"
                  style={{
                    padding: '7px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <span style={{ fontWeight: 700, color: '#fde047' }}>Collected:</span>
                  {collectedEntries.map(({ playerId, player, summary }) => (
                    <span
                      key={playerId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(0, 0, 0, 0.3)',
                        border: '1px solid rgba(255, 255, 255, 0.12)',
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: COLOR_HEX[player.color].fill,
                          border: `1px solid ${COLOR_HEX[player.color].stroke}`,
                        }}
                      />
                      <strong>{player.name}:</strong>
                      <span style={{ color: '#e2e8f0' }}>{summary}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

        {/* Left-bottom 3D Dice Tray (lazy-loaded) */}
        <React.Suspense fallback={null}>
          <DiceTray3D
            canRoll={canRoll}
            canPlayKnightPreRoll={canPlayKnightPreRoll}
            hasPendingClaims={(gameState.players[selfId]?.pendingClaimCount ?? 0) > 0}
          />
        </React.Suspense>

        {/* Subtle Top-Right Fullscreen Re-entry Button when windowed */}
        {isFullscreenSupported() && !isFullscreen && fsPromptHandled && (
          <button
            className="btn"
            style={{
              position: 'absolute',
              top: 12,
              right: 12,
              zIndex: 30,
              padding: '5px 10px',
              fontSize: 12,
            }}
            onClick={requestAppFullscreen}
            title="Enter Fullscreen"
          >
            ⛶ Fullscreen
          </button>
        )}

        {/* Prominent Fullscreen Prompt Overlay */}
        {isFullscreenSupported() && !isFullscreen && !fsPromptHandled && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 80,
              background: 'rgba(7, 13, 20, 0.72)',
              backdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <div
              className="wood-panel"
              style={{
                maxWidth: 380,
                padding: '22px 24px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                gap: 12,
                borderColor: 'var(--gold)',
              }}
            >
              <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--parchment)' }}>
                ⛶ Play in Fullscreen
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                Fullscreen gives the Catan board, numbers, and ports maximum space.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', marginTop: 4 }}>
                <button
                  className="btn btn-primary"
                  style={{ padding: '10px 16px', fontSize: 14, width: '100%' }}
                  onClick={() => {
                    requestAppFullscreen();
                    setFsPromptHandled(true);
                  }}
                >
                  Enter Fullscreen
                </button>
                <button
                  className="btn"
                  style={{ padding: '6px 12px', fontSize: 12, opacity: 0.8 }}
                  onClick={() => setFsPromptHandled(true)}
                >
                  Continue Windowed
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right Full-Height Sidebar */}
      <div className="game-dock wood-panel" style={{ position: 'relative' }}>
        {/* 1. Compact Header: Title + Ping + Settings */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
            padding: '8px 10px',
            borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
          }}
        >
          <span style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--parchment)' }}>
            Your Hand &amp; Actions
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {rttMs !== null && (
              <span style={{ fontSize: 10, color: rttMs < 80 ? '#4ade80' : '#facc15' }}>
                {rttMs}ms
              </span>
            )}
            {isFullscreenSupported() && (
              <button
                className="btn"
                style={{ padding: '4px 8px', fontSize: 12 }}
                onClick={toggleAppFullscreen}
                title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              >
                {isFullscreen ? '🗗' : '⛶'}
              </button>
            )}
            <button
              className="btn"
              style={{ padding: '4px 8px', fontSize: 12 }}
              onClick={() => setShowSettings((s) => !s)}
              title="Table Settings"
            >
              ⚙️
            </button>
          </div>
        </div>

        {showSettings && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 44,
              right: 8,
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
            {self && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={self.autoCollect}
                  onChange={(e) => wsClient.send({ type: 'setAutoCollect', autoCollect: e.target.checked })}
                />
                Auto-collect dice resources
              </label>
            )}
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
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={uiSettings.soundMuted}
                onChange={(e) => updateUiSettings({ soundMuted: e.target.checked })}
              />
              Mute sound effects
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>SFX Vol</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={uiSettings.soundVolume}
                onChange={(e) => updateUiSettings({ soundVolume: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
            </label>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 6 }}>
              Shortcuts: Space (Roll/End), B (Build), T (Trade), D (Dev), Esc (Cancel)
            </div>
            {gameState.players[selfId]?.isHost && (
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 8 }}>
                {!confirmReset ? (
                  <button
                    className="btn btn-danger"
                    style={{ width: '100%', fontSize: 12 }}
                    onClick={() => setConfirmReset(true)}
                  >
                    Reset Game to Lobby
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-danger"
                      style={{ flex: 1, fontSize: 11 }}
                      onClick={() => {
                        wsClient.send({ type: 'resetToLobby' });
                        setConfirmReset(false);
                        setShowSettings(false);
                      }}
                    >
                      Confirm Reset
                    </button>
                    <button
                      className="btn"
                      style={{ fontSize: 11 }}
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 2. Your Hand & Build Controls */}
        <HandAndBuildBar gameState={gameState} selfId={selfId} />

        {/* 3. Dock Tabs (Trade / Bank) */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
            padding: '6px 10px',
            gap: 6,
          }}
        >
          {(['trade', 'bank'] as const).map((tab) => {
            const enabled = tab === 'trade' ? tradeTabEnabled : bankTabEnabled;
            const isActive = enabled && dockTab === tab;
            return (
              <button
                key={tab}
                className={`btn ${isActive ? 'btn-primary' : ''}`}
                style={{ flex: 1, padding: '7px 10px', fontSize: 13, textTransform: 'capitalize' }}
                disabled={!enabled}
                title={
                  enabled
                    ? undefined
                    : tab === 'trade'
                      ? 'Wait for your turn to propose trades'
                      : 'Wait for your turn to trade with the bank'
                }
                onClick={() => enabled && setDockTab(tab)}
              >
                {tab}
                {tab === 'trade' && incomingOfferCount > 0 && (
                  <span
                    style={{
                      marginLeft: 5,
                      background: '#ef4444',
                      color: '#fff',
                      borderRadius: 999,
                      fontSize: 10,
                      padding: '0 5px',
                    }}
                  >
                    {incomingOfferCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>
          {dockTab === 'trade' && <TradePanel gameState={gameState} selfId={selfId} />}
          {dockTab === 'bank' && <BankPanel gameState={gameState} selfId={selfId} />}
        </div>
      </div>

      {/* Discard Modal */}
      {myDiscardRequired > 0 && self && (
        <DiscardModal required={myDiscardRequired} hand={self.resources} />
      )}
    </div>
  );
};
