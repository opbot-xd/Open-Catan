import React, { useEffect, useState } from 'react';
import {
  canAffordAnySbpAction,
  clientStateToRuleState,
  computeTotalVP,
  getActivePlayerId,
  getIncomingTradeOffers,
} from '@catan/shared';
import { useGameStore } from '../store/gameStore.js';
import { isInFullscreen, subscribeFullscreen } from '../utils/fullscreen.js';
import { CatanBoard } from './board/CatanBoard.js';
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
import { TradeAnimationOverlay } from './table/TradeAnimationOverlay.js';

export const GameTable: React.FC = () => {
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

  return (
    <main className="game-shell">
      <FlyingCardsLayer />
      <DevCardModals gameState={gameState} />
      <GameOverModal gameState={gameState} isSpectator={isSpectator} />

      {/* Full-Height Interactive Board */}
      <section className="game-board-area" aria-label="Catan game board">
        <CatanBoard gameState={gameState} selfId={selfId} />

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
          canPlayKnightPreRoll={canPlayKnightPreRoll}
        />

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
        />
      )}

      {myDiscardRequired > 0 && self && (
        <DiscardModal required={myDiscardRequired} hand={self.resources} />
      )}
    </main>
  );
};
