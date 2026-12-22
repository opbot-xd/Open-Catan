import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Dices,
  Eye,
  Landmark,
  Layers,
  Maximize2,
  Minimize2,
  Settings,
  Users,
} from 'lucide-react';
import {
  canAffordAnySbpAction,
  clientStateToRuleState,
  computeTotalVP,
  getActivePlayerId,
  getIncomingTradeOffers,
  RESOURCES,
} from '@catan/shared';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import { isFullscreenSupported, isInFullscreen, subscribeFullscreen, toggleAppFullscreen } from '../utils/fullscreen.js';
import { CatanBoard } from './board/CatanBoard.js';
import { PlayerColorDot } from './common/PlayerColorDot.js';
import { FlyingCardsLayer } from './hand/FlyingCardsLayer.js';
import { DevCardModals } from './modals/DevCardModals.js';
import { DiscardModal } from './modals/DiscardModal.js';
import { GameOverModal } from './modals/GameOverModal.js';
import { StealModal } from './modals/StealModal.js';
import { DisconnectBanner } from './table/DisconnectBanner.js';
import { FullscreenPromptOverlay } from './table/FullscreenPromptOverlay.js';
import { GameDock } from './table/GameDock.js';
import { GameLeftSidebar } from './table/GameLeftSidebar.js';
import { PhaseBanners } from './table/PhaseBanners.js';
import { SpectatorDock } from './table/SpectatorDock.js';
import { StealRevealBanner } from './table/StealRevealBanner.js';
import { TableSettingsPopover } from './table/TableSettingsPopover.js';
import { TradeAnimationOverlay } from './table/TradeAnimationOverlay.js';

type MobileSheet = 'none' | 'hand' | 'trade' | 'bank' | 'players' | 'dice' | 'table';

export const GameTable: React.FC = () => {
  const isMobile = useIsMobile();
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const role = useGameStore((s) => s.role);
  const spectatorCount = useGameStore((s) => s.spectatorCount);
  const isSpectator = role === 'spectator';
  const turnOrderRevealUntil = useGameStore((s) => s.turnOrderRevealUntil);
  const rttMs = useGameStore((s) => s.rttMs);
  const turnDeadline = useGameStore((s) => s.turnDeadline);
  const sbpDeadline = useGameStore((s) => s.sbpDeadline);
  const dockTab = useGameStore((s) => s.dockTab);
  const setDockTab = useGameStore((s) => s.setDockTab);
  const buildMode = useGameStore((s) => s.buildMode);
  const confirmTarget = useGameStore((s) => s.confirmTarget);
  const uiSettings = useGameStore((s) => s.uiSettings);
  const updateUiSettings = useGameStore((s) => s.updateUiSettings);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const orderRollWinner = useGameStore((s) => s.orderRollWinner);
  const turnCollections = useGameStore((s) => s.turnCollections);
  const turnActions = useGameStore((s) => s.turnActions);
  const bankTradeAnnouncement = useGameStore((s) => s.bankTradeAnnouncement);
  const tradeExchangeAnim = useGameStore((s) => s.tradeExchangeAnim);
  const clearTradeExchangeAnim = useGameStore((s) => s.clearTradeExchangeAnim);
  const tradeOfferBanner = useGameStore((s) => s.tradeOfferBanner);
  const clearTradeOfferBanner = useGameStore((s) => s.clearTradeOfferBanner);
  const stealReveal = useGameStore((s) => s.stealReveal);
  const clearStealReveal = useGameStore((s) => s.clearStealReveal);

  const [now, setNow] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(() => isInFullscreen());
  const [fsPromptHandled, setFsPromptHandled] = useState(() => isInFullscreen());
  const [showSettings, setShowSettings] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>('none');

  // Auto-collapse mobile sheet when player picks a build tool so the board is clear for placement
  useEffect(() => {
    if (isMobile && buildMode !== 'none') {
      setMobileSheet('none');
    }
  }, [isMobile, buildMode]);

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
    if (!tradeExchangeAnim) return;
    const t = window.setTimeout(() => clearTradeExchangeAnim(), 2900);
    return () => window.clearTimeout(t);
  }, [tradeExchangeAnim, clearTradeExchangeAnim]);

  useEffect(() => {
    if (!tradeOfferBanner) return;
    const t = window.setTimeout(() => clearTradeOfferBanner(), 2600);
    return () => window.clearTimeout(t);
  }, [tradeOfferBanner, clearTradeOfferBanner]);

  const activeId = gameState ? getActivePlayerId(gameState) : null;
  const isMe = !!selfId && activeId === selfId;
  const incomingOfferCount =
    gameState && selfId ? getIncomingTradeOffers(gameState, selfId).length : 0;
  const canTradeTurn = !!gameState && gameState.phase === 'main' && isMe;
  const canBankTurn =
    !!gameState &&
    ((gameState.phase === 'main' && isMe) ||
      (gameState.phase === 'sbp' && isMe && gameState.settings.sbpAllowMaritime));
  const tradeTabEnabled = canTradeTurn || incomingOfferCount > 0;
  // Bank stock stays viewable for everyone; only the trade controls inside are turn-gated.
  const bankTabEnabled = !!gameState;

  useEffect(() => {
    if (incomingOfferCount > 0 && dockTab !== 'trade' && !canTradeTurn) {
      setDockTab('trade');
    } else if (!tradeTabEnabled && canBankTurn && dockTab === 'trade') {
      setDockTab('bank');
    }
  }, [incomingOfferCount, canTradeTurn, tradeTabEnabled, canBankTurn, dockTab, setDockTab]);

  if (!gameState || (!selfId && !isSpectator)) return null;

  const activePlayer = activeId ? gameState.players[activeId] ?? null : null;
  const showTurnReveal = turnOrderRevealUntil > now;

  const canRoll = (gameState.phase === 'roll' || gameState.phase === 'order_roll') && isMe;
  const canEndTurn = gameState.phase === 'main' && isMe;
  const canPassSbp = gameState.phase === 'sbp' && isMe;
  const self = gameState.self;
  const canPlayKnightPreRoll =
    gameState.phase === 'roll' &&
    isMe &&
    !!self &&
    !self.playedDevThisTurn &&
    self.devCards.some((c) => c.type === 'knight' && c.boughtTurn < gameState.turnNumber);

  const myDiscardRequired =
    selfId && gameState.phase === 'discard' ? gameState.discardRequired[selfId] ?? 0 : 0;
  const ruleState = clientStateToRuleState(gameState);
  const myTotalVP = self && selfId ? computeTotalVP(ruleState, selfId) : 0;
  const myCardCount = self
    ? RESOURCES.reduce((sum, r) => sum + (self.resources[r] ?? 0), 0)
    : 0;

  const deadline = gameState.phase === 'sbp' ? sbpDeadline : turnDeadline;
  const remainingSec = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;

  const disconnectedPlayers = Object.values(gameState.players).filter((p) => !p.connected);
  const activeDisconnectedSec =
    activePlayer && !activePlayer.connected && activePlayer.disconnectedAt
      ? Math.floor((now - activePlayer.disconnectedAt) / 1000)
      : 0;

  let sbpNoBuildsNudge = false;
  if (gameState.phase === 'sbp' && isMe && self && selfId) {
    const hasPending = (gameState.players[selfId]?.pendingClaimCount ?? 0) > 0;
    sbpNoBuildsNudge = !hasPending && !canAffordAnySbpAction(ruleState, selfId);
  }

  const toggleMobileSheet = (sheet: MobileSheet) => {
    setMobileSheet((cur) => {
      const next = cur === sheet ? 'none' : sheet;
      if (next === 'trade') setDockTab('trade');
      else if (next === 'bank') setDockTab('bank');
      return next;
    });
  };

  const sidebarMobileView: 'none' | 'players' | 'dice' =
    mobileSheet === 'players' ? 'players' : mobileSheet === 'dice' ? 'dice' : 'none';
  const dockMobileSheet: 'none' | 'hand' | 'trade' | 'bank' =
    mobileSheet === 'hand' || mobileSheet === 'trade' || mobileSheet === 'bank'
      ? mobileSheet
      : 'none';

  return (
    <main className="game-shell">
      <FlyingCardsLayer />
      <DevCardModals gameState={gameState} />
      <GameOverModal gameState={gameState} isSpectator={isSpectator} />

      {/* Mobile Compact Top Bar */}
      <header className="mobile-top-bar" aria-label="Turn status and settings">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
          {activePlayer && <PlayerColorDot color={activePlayer.color} size={11} />}
          <span
            style={{
              fontSize: 14.5,
              fontWeight: 800,
              color: isMe ? '#fde047' : 'var(--parchment)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {gameState.phase === 'gameover'
              ? 'Game Over'
              : isMe
                ? 'Your Turn'
                : `${activePlayer?.name ?? 'Turn'}`}
            {remainingSec !== null ? ` · ${remainingSec}s` : ''}
          </span>
          {!isSpectator && selfId && (
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                padding: '1px 6px',
                borderRadius: 5,
                background: 'rgba(234, 179, 8, 0.16)',
                border: '1px solid rgba(234, 179, 8, 0.4)',
                color: '#fde047',
                flexShrink: 0,
              }}
            >
              {myTotalVP} VP
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
          {rttMs !== null && (
            <span style={{ fontSize: 11.5, color: rttMs < 80 ? '#4ade80' : '#facc15' }}>
              {rttMs}ms
            </span>
          )}
          {isFullscreenSupported() && (
            <button
              type="button"
              className="btn"
              style={{ padding: '6px 8px', minHeight: 36, minWidth: 36 }}
              onClick={toggleAppFullscreen}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? (
                <Minimize2 size={14} aria-hidden="true" />
              ) : (
                <Maximize2 size={14} aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ padding: '6px 8px', minHeight: 36, minWidth: 36 }}
            onClick={() => setShowSettings((s) => !s)}
            aria-label="Table Settings"
            aria-expanded={showSettings}
          >
            <Settings size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {isMobile && showSettings && (
        <TableSettingsPopover
          self={isSpectator ? null : gameState.self}
          isHost={!isSpectator && !!selfId && !!gameState.players[selfId]?.isHost}
          uiSettings={uiSettings}
          updateUiSettings={updateUiSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Full-Height Interactive Board */}
      <section className="game-board-area" aria-label="Catan game board">
        <CatanBoard gameState={gameState} selfId={selfId} />

        {/* Mobile quick-close backdrop behind open sheets */}
        {isMobile && mobileSheet !== 'none' && (
          <div
            aria-hidden="true"
            onClick={() => setMobileSheet('none')}
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.35)',
              zIndex: 48,
            }}
          />
        )}

        <GameLeftSidebar
          gameState={gameState}
          selfId={selfId}
          activeId={activeId}
          activePlayer={activePlayer}
          isMe={isMe}
          myTotalVP={myTotalVP}
          remainingSec={remainingSec}
          showTurnReveal={showTurnReveal}
          orderRollWinner={orderRollWinner}
          diceVisualSettled={diceVisualSettled}
          bankTradeAnnouncement={bankTradeAnnouncement}
          turnCollections={turnCollections}
          turnActions={turnActions}
          canRoll={canRoll}
          canEndTurn={canEndTurn}
          canPassSbp={canPassSbp}
          canPlayKnightPreRoll={canPlayKnightPreRoll}
          mobileView={sidebarMobileView}
          onCloseMobileSheet={() => setMobileSheet('none')}
        />

        {/* Mobile one-tap Roll / End Turn / Pass SBP button */}
        {isMobile && !confirmTarget && mobileSheet === 'none' && (canRoll || canEndTurn || canPassSbp) && (
          <div className="mobile-quick-roll">
            {canRoll ? (
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  padding: '10px 16px',
                  fontSize: 15,
                  boxShadow: '0 6px 18px rgba(0,0,0,0.55)',
                }}
                onClick={() => wsClient.sendAction({ type: 'rollDice' })}
              >
                <Dices size={17} aria-hidden="true" />
                <span>Roll Dice</span>
              </button>
            ) : canEndTurn ? (
              <button
                type="button"
                className="btn btn-success"
                style={{
                  padding: '10px 16px',
                  fontSize: 15,
                  boxShadow: '0 6px 18px rgba(0,0,0,0.55)',
                }}
                onClick={() => wsClient.sendAction({ type: 'endTurn' })}
              >
                <span>End Turn</span>
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  padding: '10px 16px',
                  fontSize: 15,
                  boxShadow: '0 6px 18px rgba(0,0,0,0.55)',
                }}
                onClick={() => wsClient.sendAction({ type: 'passSbp' })}
              >
                <span>Pass SBP</span>
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <DisconnectBanner
          disconnectedPlayers={disconnectedPlayers}
          activeId={activeId}
          activeDisconnectedSec={activeDisconnectedSec}
          now={now}
        />

        <div className="board-safe-overlay">
          <PhaseBanners
            gameState={gameState}
            selfId={selfId}
            activeId={activeId}
            activePlayer={activePlayer}
            isMe={isMe}
            remainingSec={remainingSec}
            sbpNoBuildsNudge={sbpNoBuildsNudge}
          />

          {gameState.phase === 'robber_steal' && isMe && <StealModal gameState={gameState} />}

          {stealReveal && (
            <StealRevealBanner
              gameState={gameState}
              selfId={selfId}
              stealReveal={stealReveal}
              onDismiss={clearStealReveal}
            />
          )}

          <TradeAnimationOverlay
            gameState={gameState}
            tradeExchangeAnim={tradeExchangeAnim}
            tradeOfferBanner={tradeOfferBanner}
          />
        </div>

        <FullscreenPromptOverlay
          isFullscreen={isFullscreen}
          fsPromptHandled={fsPromptHandled}
          onDismiss={() => setFsPromptHandled(true)}
        />
      </section>

      {isSpectator || !selfId ? (
        <SpectatorDock
          gameState={gameState}
          spectatorCount={spectatorCount}
          rttMs={rttMs}
          isFullscreen={isFullscreen}
          uiSettings={uiSettings}
          updateUiSettings={updateUiSettings}
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          isMobile={isMobile}
          mobileOpen={mobileSheet === 'table'}
          onCloseMobileSheet={() => setMobileSheet('none')}
        />
      ) : (
        <GameDock
          gameState={gameState}
          selfId={selfId}
          rttMs={rttMs}
          isFullscreen={isFullscreen}
          dockTab={dockTab}
          setDockTab={setDockTab}
          tradeTabEnabled={tradeTabEnabled}
          bankTabEnabled={bankTabEnabled}
          incomingOfferCount={incomingOfferCount}
          uiSettings={uiSettings}
          updateUiSettings={updateUiSettings}
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          isMobile={isMobile}
          mobileSheet={dockMobileSheet}
          onCloseMobileSheet={() => setMobileSheet('none')}
        />
      )}

      {/* Mobile Bottom Tab Navigation */}
      <nav
        className={`mobile-bottom-nav${isSpectator || !selfId ? ' spectator-nav' : ''}`}
        aria-label="Mobile game navigation"
      >
        {isSpectator || !selfId ? (
          <>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'table' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'table'}
              onClick={() => toggleMobileSheet('table')}
            >
              <Eye size={19} aria-hidden="true" />
              <span>Table</span>
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'players' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'players'}
              onClick={() => toggleMobileSheet('players')}
            >
              <Users size={19} aria-hidden="true" />
              <span>Players</span>
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'dice' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'dice'}
              onClick={() => toggleMobileSheet('dice')}
            >
              <Dices size={19} aria-hidden="true" />
              <span>Dice{gameState.lastRoll ? ` (${gameState.lastRoll.total})` : ''}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'hand' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'hand'}
              onClick={() => toggleMobileSheet('hand')}
            >
              <Layers size={19} aria-hidden="true" />
              <span>Hand ({myCardCount})</span>
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'trade' ? ' is-active' : incomingOfferCount > 0 ? ' is-alert' : ''}`}
              aria-pressed={mobileSheet === 'trade'}
              onClick={() => toggleMobileSheet('trade')}
            >
              <ArrowLeftRight size={19} aria-hidden="true" />
              <span>Trade</span>
              {incomingOfferCount > 0 && (
                <span className="mobile-nav-badge">{incomingOfferCount}</span>
              )}
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'bank' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'bank'}
              onClick={() => toggleMobileSheet('bank')}
            >
              <Landmark size={19} aria-hidden="true" />
              <span>Bank</span>
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'players' ? ' is-active' : ''}`}
              aria-pressed={mobileSheet === 'players'}
              onClick={() => toggleMobileSheet('players')}
            >
              <Users size={19} aria-hidden="true" />
              <span>Players</span>
            </button>
            <button
              type="button"
              className={`mobile-nav-btn${mobileSheet === 'dice' ? ' is-active' : canRoll ? ' is-alert' : ''}`}
              aria-pressed={mobileSheet === 'dice'}
              onClick={() => toggleMobileSheet('dice')}
            >
              <Dices size={19} aria-hidden="true" />
              <span>{canRoll ? 'Roll!' : `Dice${gameState.lastRoll ? ` (${gameState.lastRoll.total})` : ''}`}</span>
            </button>
          </>
        )}
      </nav>

      {myDiscardRequired > 0 && self && (
        <DiscardModal required={myDiscardRequired} hand={self.resources} />
      )}
    </main>
  );
};
