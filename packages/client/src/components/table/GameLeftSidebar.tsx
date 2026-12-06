import React from 'react';
import { RESOURCES, type ClientGameState, type PublicPlayerState } from '@catan/shared';
import type { BankTradeAnnouncement, TurnPlayerActions } from '../../store/types.js';
import { PlayersHud } from './PlayersHud.js';
import { TurnAnnouncements } from './TurnAnnouncements.js';

const DiceTray3D = React.lazy(() =>
  import('../dice/DiceTray3D.js').catch((err) => {
    if (!sessionStorage.getItem('catan_chunk_reload')) {
      sessionStorage.setItem('catan_chunk_reload', '1');
      window.location.reload();
    }
    throw err;
  }),
);

interface GameLeftSidebarProps {
  gameState: ClientGameState;
  selfId: string;
  activeId: string | null;
  activePlayer: PublicPlayerState | null;
  isMe: boolean;
  myTotalVP: number;
  remainingSec: number | null;
  showTurnReveal: boolean;
  orderRollWinner: { winnerId: string; total: number } | null;
  diceVisualSettled: boolean;
  bankTradeAnnouncement: BankTradeAnnouncement | null;
  turnCollections: Record<string, Partial<Record<(typeof RESOURCES)[number], number>>>;
  turnActions: Record<string, TurnPlayerActions>;
  canRoll: boolean;
  canPlayKnightPreRoll: boolean;
  hasPendingClaims: boolean;
}

export const GameLeftSidebar: React.FC<GameLeftSidebarProps> = ({
  gameState,
  selfId,
  activeId,
  activePlayer,
  isMe,
  myTotalVP,
  remainingSec,
  showTurnReveal,
  orderRollWinner,
  diceVisualSettled,
  bankTradeAnnouncement,
  turnCollections,
  turnActions,
  canRoll,
  canPlayKnightPreRoll,
  hasPendingClaims,
}) => (
  <aside
    className="game-left-sidebar wood-panel"
    aria-label="Players, turn log, and dice"
  >
    <PlayersHud
      gameState={gameState}
      selfId={selfId}
      activeId={activeId}
      activePlayer={activePlayer}
      isMe={isMe}
      myTotalVP={myTotalVP}
      remainingSec={remainingSec}
    />

    <TurnAnnouncements
      gameState={gameState}
      showTurnReveal={showTurnReveal}
      orderRollWinner={orderRollWinner}
      diceVisualSettled={diceVisualSettled}
      bankTradeAnnouncement={bankTradeAnnouncement}
      turnCollections={turnCollections}
      turnActions={turnActions}
    />

    <React.Suspense fallback={<div style={{ height: 196, flexShrink: 0 }} />}>
      <DiceTray3D
        canRoll={canRoll}
        canPlayKnightPreRoll={canPlayKnightPreRoll}
        hasPendingClaims={hasPendingClaims}
      />
    </React.Suspense>
  </aside>
);
