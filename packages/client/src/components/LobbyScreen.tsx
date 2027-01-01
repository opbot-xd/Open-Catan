import React, { useEffect, useState } from 'react';
import { useGameStore } from '../store/gameStore.js';
import { isInFullscreen, subscribeFullscreen } from '../utils/fullscreen.js';
import { LobbyActionFooter } from './lobby/LobbyActionFooter.js';
import { LobbyBoardPreview } from './lobby/LobbyBoardPreview.js';
import { LobbyDevDeckPanel } from './lobby/LobbyDevDeckPanel.js';
import { LobbyHeader } from './lobby/LobbyHeader.js';
import { LobbyPlayersPanel } from './lobby/LobbyPlayersPanel.js';
import { LobbyRulesPanel } from './lobby/LobbyRulesPanel.js';

export const LobbyScreen: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const role = useGameStore((s) => s.role);
  const spectatorCount = useGameStore((s) => s.spectatorCount);
  const llmBotsAvailable = useGameStore((s) => s.llmBotsAvailable);
  const maxLlmBots = useGameStore((s) => s.maxLlmBots);
  const addToast = useGameStore((s) => s.addToast);

  const [isFullscreen, setIsFullscreen] = useState(() => isInFullscreen());

  useEffect(() => subscribeFullscreen(setIsFullscreen), []);

  if (!gameState) return null;
  const isSpectator = role === 'spectator';
  const self = selfId ? gameState.players[selfId] : undefined;
  const isHost = !isSpectator && (self?.isHost ?? false);

  const playersBySeat = Object.values(gameState.players).sort(
    (a, b) => a.seatIndex - b.seatIndex,
  );
  const readyOrHostCount = playersBySeat.filter((p) => p.ready || p.isHost).length;
  const allReady =
    readyOrHostCount === playersBySeat.length &&
    playersBySeat.length >= gameState.settings.minPlayers;
  const canStart = isHost && allReady;

  const copySeed = () => {
    void navigator.clipboard?.writeText(gameState.settings.boardSeed);
    addToast(`Copied seed: ${gameState.settings.boardSeed}`, 'success');
  };

  return (
    <main className="lobby-shell">
      <LobbyHeader
        playerCount={playersBySeat.length}
        readyCount={readyOrHostCount}
        allReady={allReady}
        isFullscreen={isFullscreen}
      />

      <div className="lobby-main">
        <aside className="lobby-sidebar" aria-label="Lobby setup">
          <div className="lobby-scroll">
            <LobbyPlayersPanel
              playersBySeat={playersBySeat}
              selfId={selfId}
              minPlayers={gameState.settings.minPlayers}
              isHost={isHost}
              isSpectator={isSpectator}
              llmBotsAvailable={llmBotsAvailable}
              maxLlmBots={maxLlmBots}
            />
            <LobbyRulesPanel
              settings={gameState.settings}
              isHost={isHost}
              playerCount={playersBySeat.length}
            />
            <LobbyDevDeckPanel boardSize={gameState.settings.boardSize} />
          </div>

          <LobbyActionFooter
            isHost={isHost}
            self={self}
            playerCount={playersBySeat.length}
            minPlayers={gameState.settings.minPlayers}
            canStart={canStart}
            isSpectator={isSpectator}
            spectatorCount={spectatorCount}
          />
        </aside>

        <LobbyBoardPreview
          gameState={gameState}
          selfId={selfId}
          isHost={isHost}
          onCopySeed={copySeed}
        />
      </div>
    </main>
  );
};
