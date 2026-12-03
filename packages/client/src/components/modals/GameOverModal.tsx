import React from 'react';
import { RESOURCES, type ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { COLOR_HEX } from '../board/CatanBoard.js';

interface GameOverModalProps {
  gameState: ClientGameState;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({ gameState }) => {
  if (gameState.phase !== 'gameover' || !gameState.winnerId) return null;
  const winner = gameState.players[gameState.winnerId];

  const rows = gameState.turnOrder
    .map((id) => {
      const p = gameState.players[id];
      const sets = p.pieces.settlements.length;
      const cities = p.pieces.cities.length * 2;
      const lr = gameState.longestRoadHolder === id ? 2 : 0;
      const la = gameState.largestArmyHolder === id ? 2 : 0;
      const vpCards = p.revealedVPCards ?? 0;
      const total = sets + cities + lr + la + vpCards;
      const produced = RESOURCES.reduce(
        (sum, r) => sum + (gameState.stats.resourcesProduced[id]?.[r] ?? 0),
        0,
      );
      return { p, sets, cities, lr, la, vpCards, total, produced };
    })
    .sort((a, b) => b.total - a.total);

  const rollNums = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const maxRollCount = Math.max(
    1,
    ...rollNums.map((n) => gameState.stats.rollHistogram[n] ?? 0),
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        zIndex: 8500,
      }}
    >
      <div
        className="wood-panel"
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: 24,
          borderColor: 'var(--gold)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <div style={{ fontSize: 32 }}>🏆</div>
          <h2 style={{ margin: '4px 0', fontSize: 24, color: 'var(--gold-bright)' }}>
            {winner?.name ?? 'Winner'} Wins!
          </h2>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Turns played: {gameState.stats.totalTurns} · Player trades completed:{' '}
            {gameState.stats.tradesCompleted}
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginBottom: 18 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(212,168,92,0.3)', textAlign: 'left', color: 'var(--text-muted)' }}>
              <th style={{ padding: '6px 4px' }}>Player</th>
              <th>Settl.</th>
              <th>Cities</th>
              <th>LR</th>
              <th>LA</th>
              <th>VP Cards</th>
              <th>Total VP</th>
              <th>Res. Prod</th>
              <th>Robbed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, sets, cities, lr, la, vpCards, total, produced }) => (
              <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                <td style={{ padding: '8px 4px', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: COLOR_HEX[p.color].fill,
                    }}
                  />
                  {p.name}
                </td>
                <td>{sets}</td>
                <td>{cities}</td>
                <td>{lr}</td>
                <td>{la}</td>
                <td>{vpCards}</td>
                <td style={{ fontWeight: 800, color: '#fde047' }}>{total}</td>
                <td>{produced}</td>
                <td>{gameState.stats.robberHits[p.id] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Dice Roll Histogram */}
        <div style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, color: 'var(--parchment)' }}>
            Dice Roll Distribution
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 80 }}>
            {rollNums.map((n) => {
              const count = gameState.stats.rollHistogram[n] ?? 0;
              const pct = (count / maxRollCount) * 100;
              return (
                <div key={n} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{count}</div>
                  <div
                    style={{
                      width: '100%',
                      height: `${Math.max(4, pct * 0.55)}px`,
                      background: n === 6 || n === 8 ? '#dc2626' : n === 7 ? '#7f1d1d' : '#eab308',
                      borderRadius: '4px 4px 0 0',
                    }}
                  />
                  <div style={{ fontSize: 11, fontWeight: 700 }}>{n}</div>
                </div>
              );
            })}
          </div>
        </div>

        <button
          className="btn btn-primary"
          style={{ width: '100%', padding: '10px 16px', fontSize: 15 }}
          onClick={() => wsClient.send({ type: 'rematch' })}
        >
          🔄 Play Rematch (Same Seats, New Board)
        </button>
      </div>
    </div>
  );
};
