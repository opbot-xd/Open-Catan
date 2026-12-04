import React, { useState } from 'react';
import type { ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { CatanBoard } from '../board/CatanBoard.js';

interface LobbyBoardPreviewProps {
  gameState: ClientGameState;
  selfId: string;
  isHost: boolean;
  onCopySeed: () => void;
}

export const LobbyBoardPreview: React.FC<LobbyBoardPreviewProps> = ({
  gameState,
  selfId,
  isHost,
  onCopySeed,
}) => {
  const [seedInput, setSeedInput] = useState('');

  return (
    <div className="lobby-board-preview">
      <div
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          zIndex: 20,
          padding: '6px 10px',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Seed: <strong style={{ color: 'var(--parchment)' }}>{gameState.settings.boardSeed}</strong>
        </span>
        <button className="btn" style={{ padding: '3px 8px', fontSize: 11 }} onClick={onCopySeed}>
          Copy
        </button>
        {isHost && (
          <>
            <input
              className="input"
              style={{ width: 96, padding: '3px 7px', fontSize: 11 }}
              placeholder="Custom seed"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
            />
            <button
              className="btn btn-primary"
              style={{ padding: '4px 10px', fontSize: 11 }}
              onClick={() => {
                wsClient.send({
                  type: 'rerollBoard',
                  seed: seedInput.trim() || undefined,
                });
                setSeedInput('');
              }}
            >
              🎲 Reroll Board
            </button>
          </>
        )}
      </div>
      <CatanBoard gameState={gameState} selfId={selfId} previewOnly />
    </div>
  );
};
