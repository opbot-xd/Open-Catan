import React, { useState } from 'react';
import { Copy, Dices } from 'lucide-react';
import type { ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { CatanBoard } from '../board/CatanBoard.js';

interface LobbyBoardPreviewProps {
  gameState: ClientGameState;
  selfId: string | null;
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
    <section className="lobby-board-preview" aria-label="Board preview">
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
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 5,
            background: 'rgba(234, 179, 8, 0.14)',
            border: '1px solid rgba(234, 179, 8, 0.35)',
            color: '#fde047',
          }}
        >
          {gameState.board.size === 'standard' ? '4-Player · 19 Hexes' : 'Big Board · 30 Hexes'}
        </span>
        <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>
          Seed: <strong style={{ color: 'var(--parchment)' }}>{gameState.settings.boardSeed}</strong>
        </span>
        <button
          type="button"
          className="btn"
          style={{ padding: '3px 8px', fontSize: 13 }}
          onClick={onCopySeed}
        >
          <Copy size={12} aria-hidden="true" />
          <span>Copy</span>
        </button>
        {isHost && (
          <>
            <input
              className="input"
              aria-label="Custom board seed"
              style={{ width: 108, padding: '3px 7px', fontSize: 13 }}
              placeholder="Custom seed"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '4px 10px', fontSize: 13 }}
              onClick={() => {
                wsClient.send({
                  type: 'rerollBoard',
                  seed: seedInput.trim() || undefined,
                });
                setSeedInput('');
              }}
            >
              <Dices size={12} aria-hidden="true" />
              <span>Reroll Board</span>
            </button>
          </>
        )}
      </div>
      <CatanBoard gameState={gameState} selfId={selfId} previewOnly />
    </section>
  );
};
