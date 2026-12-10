import { useEffect } from 'react';
import { getActivePlayerId, getIncomingTradeOffers } from '@catan/shared';
import { dispatchConfirmTarget } from '../components/board/confirmAction.js';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';

export function useKeyboardShortcuts(): void {
  useEffect(() => {
    const isInputFocused = () => {
      const tag = document.activeElement?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused() || e.repeat) return;

      const store = useGameStore.getState();
      const gs = store.gameState;
      const me = store.selfId;
      if (!gs || !me) return;

      if (e.code === 'Escape') {
        store.setBuildMode('none');
        store.setConfirmTarget(null);
        store.setDevModal('none');
        return;
      }
      if (e.code === 'Enter' && store.confirmTarget) {
        e.preventDefault();
        dispatchConfirmTarget(store.confirmTarget);
        store.setConfirmTarget(null);
        return;
      }
      if (e.code === 'KeyT') {
        const activeId = getActivePlayerId(gs);
        const hasIncoming = getIncomingTradeOffers(gs, me).length > 0;
        if ((gs.phase === 'main' && activeId === me) || hasIncoming) {
          store.setDockTab('trade');
        }
        return;
      }
      if (e.code === 'KeyB') {
        const order: Array<'none' | 'road' | 'settlement' | 'city'> = [
          'none',
          'road',
          'settlement',
          'city',
        ];
        const next = order[(order.indexOf(store.buildMode) + 1) % order.length];
        store.setBuildMode(next);
        return;
      }
      if (e.code === 'KeyD') {
        wsClient.sendAction({ type: 'buyDevCard' });
        return;
      }
      if (e.code === 'Space') {
        const activeId = getActivePlayerId(gs);
        if (activeId !== me) return;
        e.preventDefault();
        if (gs.phase === 'roll' || gs.phase === 'order_roll') {
          wsClient.sendAction({ type: 'rollDice' });
        } else if (gs.phase === 'main') {
          wsClient.sendAction({ type: 'endTurn' });
        } else if (gs.phase === 'sbp') {
          wsClient.sendAction({ type: 'passSbp' });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
