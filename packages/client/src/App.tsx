import React, { useEffect, useState } from 'react';
import { assetManager, type AssetProgress } from './assets/assetManager.js';
import { soundEngine } from './audio/soundEngine.js';
import { GateScreen } from './components/GateScreen.js';
import { GameTable } from './components/GameTable.js';
import { LobbyScreen } from './components/LobbyScreen.js';
import { VoiceBar } from './components/voice/VoiceBar.js';
import { wsClient } from './net/wsClient.js';
import { useGameStore } from './store/gameStore.js';
import { voiceManager } from './voice/voiceManager.js';

export const App: React.FC = () => {
  const [assetProgress, setAssetProgress] = useState<AssetProgress>({
    loaded: 0,
    total: 1,
    ready: false,
  });

  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const wsStatus = useGameStore((s) => s.wsStatus);
  const toasts = useGameStore((s) => s.toasts);
  const uiSettings = useGameStore((s) => s.uiSettings);

  useEffect(() => {
    soundEngine.init();
    void assetManager.preloadAll(setAssetProgress);
    const savedRoom = wsClient.getSavedRoomCode();
    const savedToken = wsClient.getSavedToken();
    if (savedRoom && savedToken) {
      wsClient.connect(savedRoom);
    }
  }, []);

  // Sync sound engine settings
  useEffect(() => {
    soundEngine.applySettings(uiSettings.soundMuted, uiSettings.soundVolume);
  }, [uiSettings.soundMuted, uiSettings.soundVolume]);

  // Dynamic Tab Title alerts
  useEffect(() => {
    if (!gameState || !selfId || gameState.phase === 'lobby') {
      document.title = 'Private Catan (Up to 8 Players)';
      return;
    }
    const discardReq = gameState.phase === 'discard' ? gameState.discardRequired[selfId] ?? 0 : 0;
    const activeId =
      gameState.phase === 'setup' && gameState.setup
        ? gameState.turnOrder[gameState.setup.orderIndex]
        : gameState.phase === 'sbp' || gameState.returnPhase === 'sbp'
          ? gameState.sbpQueue[gameState.sbpIndex]
          : gameState.turnOrder[gameState.turnIndex];
    const hasOffer = gameState.tradeOffers.some(
      (o) =>
        o.fromPlayerId !== selfId &&
        (!o.toPlayerIds || o.toPlayerIds.includes(selfId)) &&
        !o.declinedBy.includes(selfId),
    );

    if (discardReq > 0) {
      document.title = `⚠️ Discard ${discardReq} Cards! — Catan`;
    } else if (activeId === selfId && gameState.phase !== 'gameover') {
      document.title = '🔔 Your Turn! — Catan';
    } else if (hasOffer) {
      document.title = '🤝 Trade Offer! — Catan';
    } else {
      document.title = 'Private Catan (Up to 8 Players)';
    }
  }, [gameState, selfId]);

  // Global keyboard shortcuts: Space, B, T, D, V (PTT), Esc
  useEffect(() => {
    const isInputFocused = () => {
      const tag = document.activeElement?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyV' && !isInputFocused()) {
        voiceManager.setPttActive(true);
        return;
      }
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
      if (e.code === 'KeyT') {
        const activeId = gs.phase === 'sbp' ? gs.sbpQueue[gs.sbpIndex] : gs.turnOrder[gs.turnIndex];
        const hasIncoming = gs.tradeOffers.some(
          (o) =>
            o.fromPlayerId !== me &&
            (!o.toPlayerIds || o.toPlayerIds.includes(me)) &&
            !o.declinedBy.includes(me),
        );
        if ((gs.phase === 'main' && activeId === me) || hasIncoming) {
          store.setDockTab('trade');
        }
        return;
      }
      if (e.code === 'KeyB') {
        const order: Array<'none' | 'road' | 'settlement' | 'city'> = ['none', 'road', 'settlement', 'city'];
        const next = order[(order.indexOf(store.buildMode) + 1) % order.length];
        store.setBuildMode(next);
        return;
      }
      if (e.code === 'KeyD') {
        wsClient.sendAction({ type: 'buyDevCard' });
        return;
      }
      if (e.code === 'Space') {
        const activeId =
          gs.phase === 'sbp' ? gs.sbpQueue[gs.sbpIndex] : gs.turnOrder[gs.turnIndex];
        if (activeId !== me) return;
        e.preventDefault();
        if (gs.phase === 'roll') wsClient.sendAction({ type: 'rollDice' });
        else if (gs.phase === 'main') wsClient.sendAction({ type: 'endTurn' });
        else if (gs.phase === 'sbp') wsClient.sendAction({ type: 'passSbp' });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyV') {
        voiceManager.setPttActive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  if (!assetProgress.ready) {
    const pct = Math.round((assetProgress.loaded / Math.max(1, assetProgress.total)) * 100);
    return (
      <div
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--parchment)' }}>
          Preparing the Catan Table…
        </div>
        <div
          style={{
            width: 260,
            height: 10,
            borderRadius: 6,
            background: 'rgba(255,255,255,0.1)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #eab308, #fde047)',
              transition: 'width 0.15s ease',
            }}
          />
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {assetProgress.loaded} / {assetProgress.total} assets
        </div>
      </div>
    );
  }

  return (
    <div
      className={uiSettings.highContrast ? 'high-contrast' : ''}
      style={{ width: '100%', height: '100%', position: 'relative' }}
    >
      {/* Non-blocking Reconnecting pill */}
      {wsStatus === 'reconnecting' && (
        <div
          className="wood-panel"
          style={{
            position: 'fixed',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '6px 14px',
            fontSize: 13,
            fontWeight: 700,
            color: '#fde047',
            borderColor: '#eab308',
            zIndex: 9000,
          }}
        >
          Reconnecting…
        </div>
      )}

      {/* Toasts */}
      <div
        style={{
          position: 'fixed',
          top: 56,
          right: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          zIndex: 8500,
          pointerEvents: 'none',
        }}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="wood-panel"
            style={{
              padding: '8px 14px',
              fontSize: 13,
              fontWeight: 600,
              borderColor:
                t.tone === 'error'
                  ? '#ef4444'
                  : t.tone === 'success'
                    ? '#22c55e'
                    : 'rgba(234, 179, 8, 0.45)',
              color: t.tone === 'error' ? '#fecaca' : 'var(--text-main)',
            }}
          >
            {t.text}
          </div>
        ))}
      </div>

      {!gameState || !selfId ? (
        <GateScreen />
      ) : gameState.phase === 'lobby' ? (
        <LobbyScreen voiceBar={<VoiceBar />} />
      ) : (
        <GameTable />
      )}
    </div>
  );
};
