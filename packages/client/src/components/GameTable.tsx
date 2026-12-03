import React from 'react';
import { useGameStore } from '../store/gameStore.js';
import { CatanBoard, COLOR_HEX } from './board/CatanBoard.js';

export const GameTable: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const turnOrderRevealUntil = useGameStore((s) => s.turnOrderRevealUntil);
  const rttMs = useGameStore((s) => s.rttMs);

  if (!gameState || !selfId) return null;

  const activeId =
    gameState.phase === 'setup' && gameState.setup
      ? gameState.turnOrder[gameState.setup.orderIndex]
      : gameState.phase === 'sbp'
        ? gameState.sbpQueue[gameState.sbpIndex]
        : gameState.turnOrder[gameState.turnIndex];

  const activePlayer = activeId ? gameState.players[activeId] : null;
  const isMe = activeId === selfId;
  const showTurnReveal = turnOrderRevealUntil > Date.now();

  return (
    <div className="game-shell">
      <div
        className="game-top wood-panel"
        style={{
          padding: '8px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {gameState.turnOrder.map((pId, idx) => {
            const p = gameState.players[pId];
            if (!p) return null;
            const pal = COLOR_HEX[p.color];
            const isAct = pId === activeId;
            return (
              <div
                key={pId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 8,
                  border: `2px solid ${isAct ? '#fde047' : 'rgba(255,255,255,0.1)'}`,
                  background: isAct ? 'rgba(234, 179, 8, 0.16)' : 'rgba(0,0,0,0.25)',
                }}
              >
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>#{idx + 1}</span>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: pal.fill,
                    border: `1px solid ${pal.stroke}`,
                  }}
                />
                <span style={{ fontWeight: 700, fontSize: 13 }}>{p.name}</span>
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {rttMs !== null ? `${rttMs} ms` : ''}
        </div>
      </div>

      <div className="game-board-area">
        <CatanBoard gameState={gameState} selfId={selfId} />

        {gameState.phase === 'setup' && gameState.setup && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              padding: '8px 14px',
              fontSize: 13,
              fontWeight: 600,
              borderColor: isMe ? 'var(--gold)' : undefined,
            }}
          >
            {isMe
              ? `Your Setup (Round ${gameState.setup.round}): Place a ${gameState.setup.step}`
              : `Waiting for ${activePlayer?.name ?? 'player'} to place ${gameState.setup.step}…`}
          </div>
        )}

        {showTurnReveal && (
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              bottom: 16,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '10px 18px',
              fontSize: 14,
              fontWeight: 700,
              borderColor: 'var(--gold)',
            }}
          >
            Turn Order: {gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}
          </div>
        )}
      </div>

      <div className="game-hand wood-panel" style={{ padding: '10px 14px', fontSize: 13 }}>
        Phase: <strong>{gameState.phase}</strong>
      </div>

      <div className="game-dock wood-panel" style={{ padding: 12, fontSize: 13 }}>
        Dock loading in next milestone…
      </div>
    </div>
  );
};
