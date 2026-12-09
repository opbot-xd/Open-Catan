import React, { useEffect, useState } from 'react';
import { assetManager, type AssetProgress } from './assets/assetManager.js';
import { soundEngine } from './audio/soundEngine.js';
import { AssetLoadingScreen } from './components/AssetLoadingScreen.js';
import { GateScreen } from './components/GateScreen.js';
import { GameTable } from './components/GameTable.js';
import { LobbyScreen } from './components/LobbyScreen.js';
import { ToastStack } from './components/ToastStack.js';
import { useDocumentTitleAlerts } from './hooks/useDocumentTitleAlerts.js';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts.js';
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
  const role = useGameStore((s) => s.role);
  const wsStatus = useGameStore((s) => s.wsStatus);
  const toasts = useGameStore((s) => s.toasts);
  const uiSettings = useGameStore((s) => s.uiSettings);

  useEffect(() => {
    soundEngine.init();
    void assetManager.preloadAll(setAssetProgress);
    const savedRoom = wsClient.getSavedRoomCode();
    const savedToken = wsClient.getSavedToken();
    if (savedRoom && wsClient.getSavedSpectate()) {
      wsClient.spectate(savedRoom);
    } else if (savedRoom && savedToken) {
      wsClient.connect(savedRoom);
    }
  }, []);

  useEffect(() => {
    soundEngine.applySettings(uiSettings.soundMuted, uiSettings.soundVolume);
  }, [uiSettings.soundMuted, uiSettings.soundVolume]);

  useDocumentTitleAlerts(gameState, selfId);
  useKeyboardShortcuts();

  const hasSession = !!gameState && (!!selfId || role === 'spectator');

  if (hasSession && !assetProgress.ready) {
    return <AssetLoadingScreen progress={assetProgress} />;
  }

  return (
    <div
      className={uiSettings.highContrast ? 'high-contrast' : ''}
      style={{ width: '100%', height: '100%', position: 'relative' }}
    >
      {wsStatus === 'reconnecting' && (
        <div
          className="wood-panel"
          style={{
            position: 'fixed',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '6px 14px',
            fontSize: 15,
            fontWeight: 700,
            color: '#fde047',
            borderColor: '#eab308',
            zIndex: 9000,
          }}
        >
          Reconnecting…
        </div>
      )}

      <ToastStack toasts={toasts} />

      {!hasSession ? (
        <GateScreen />
      ) : gameState.phase === 'lobby' ? (
        <LobbyScreen />
      ) : (
        <GameTable />
      )}
    </div>
  );
};
