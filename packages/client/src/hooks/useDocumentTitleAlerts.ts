import { useEffect } from 'react';
import {
  getActivePlayerId,
  getIncomingTradeOffers,
  type ClientGameState,
} from '@catan/shared';

const DEFAULT_TITLE = 'Private Catan (Up to 8 Players)';

export function useDocumentTitleAlerts(
  gameState: ClientGameState | null,
  selfId: string | null,
): void {
  useEffect(() => {
    if (!gameState || !selfId || gameState.phase === 'lobby') {
      document.title = DEFAULT_TITLE;
      return;
    }
    const discardReq = gameState.phase === 'discard' ? gameState.discardRequired[selfId] ?? 0 : 0;
    const activeId = getActivePlayerId(gameState);
    const hasOffer = getIncomingTradeOffers(gameState, selfId).length > 0;

    if (discardReq > 0) {
      document.title = `⚠️ Discard ${discardReq} Cards! — Catan`;
    } else if (activeId === selfId && gameState.phase !== 'gameover') {
      document.title = '🔔 Your Turn! — Catan';
    } else if (hasOffer) {
      document.title = '🤝 Trade Offer! — Catan';
    } else {
      document.title = DEFAULT_TITLE;
    }
  }, [gameState, selfId]);
}
