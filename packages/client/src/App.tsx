import React, { useEffect, useState } from 'react';
import { assetManager, type AssetProgress } from './assets/assetManager.js';
import { GateScreen } from './components/GateScreen.js';
import { GameTable } from './components/GameTable.js';
import { LobbyScreen } from './components/LobbyScreen.js';
import { wsClient } from './net/wsClient.js';
import { useGameStore } from './store/gameStore.js';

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
    void assetManager.preloadAll(setAssetProgress);
    const savedRoom = wsClient.getSavedRoomCode();
    const savedToken = wsClient.getSavedToken();
    if (savedRoom && savedToken) {
      wsClient.connect(savedRoom);
    }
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
        <LobbyScreen
          voiceBar={
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              🎙️ Voice ready in Milestone 7
            </span>
          }
        />
      ) : (
        <GameTable />
      )}
    </div>
  );
};
