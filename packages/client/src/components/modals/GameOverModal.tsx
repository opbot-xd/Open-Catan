import React from 'react';
import { Bot, RotateCcw, Trophy } from 'lucide-react';
import { RESOURCES, type ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface GameOverModalProps {
  gameState: ClientGameState;
  isSpectator?: boolean;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({ gameState, isSpectator = false }) => {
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

  const EXPECTED_WEIGHTS: Record<number, number> = {
    2: 1,
    3: 2,
    4: 3,
    5: 4,
    6: 5,
    7: 6,
    8: 5,
    9: 4,
    10: 3,
    11: 2,
    12: 1,
  };
  const rollNums = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const totalRolls = rollNums.reduce(
    (sum, n) => sum + (gameState.stats.rollHistogram[n] ?? 0),
    0,
  );
  const maxActual = Math.max(0, ...rollNums.map((n) => gameState.stats.rollHistogram[n] ?? 0));
  const maxExpected = totalRolls > 0 ? (totalRolls * 6) / 36 : 0;
  const maxRollScale = Math.max(1, maxActual, maxExpected);
  const mostRolledNums =
    totalRolls > 0 && maxActual > 0
      ? rollNums.filter((n) => (gameState.stats.rollHistogram[n] ?? 0) === maxActual)
      : [];
  const sevensCount = gameState.stats.rollHistogram[7] ?? 0;
  const sevensPct = totalRolls > 0 ? Math.round((sevensCount / totalRolls) * 100) : 0;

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
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-modal-title"
        className="wood-panel"
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '90dvh',
          overflowY: 'auto',
          padding: 'clamp(14px, 3vw, 24px)',
          borderColor: 'var(--gold)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
            <Trophy size={32} color="var(--gold-bright)" aria-hidden="true" />
          </div>
          <h2 id="gameover-modal-title" style={{ margin: '4px 0', fontSize: 27, color: 'var(--gold-bright)' }}>
            {winner?.name ?? 'Winner'} Wins!
          </h2>
          <div style={{ fontSize: 15, color: 'var(--text-muted)' }}>
            Turns played: {gameState.stats.totalTurns} · Player trades completed:{' '}
            {gameState.stats.tradesCompleted}
          </div>
        </div>

        <div
          role="region"
          aria-label="Final scoreboard"
          tabIndex={0}
          style={{ overflowX: 'auto', marginBottom: 18, WebkitOverflowScrolling: 'touch' }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(212,168,92,0.3)', textAlign: 'left', color: 'var(--text-muted)' }}>
                <th scope="col" style={{ padding: '6px 4px' }}>Player</th>
                <th scope="col">Settl.</th>
                <th scope="col">Cities</th>
                <th scope="col">LR</th>
                <th scope="col">LA</th>
                <th scope="col">VP Cards</th>
                <th scope="col">Total VP</th>
                <th scope="col">Res. Prod</th>
                <th scope="col">Robbed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, sets, cities, lr, la, vpCards, total, produced }) => (
                <tr key={p.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                  <td style={{ padding: '8px 4px', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <PlayerColorDot color={p.color} size={10} />
                    <span>{p.name}</span>
                    {p.isBot && (
                      <span
                        style={{
                          background: 'rgba(14, 116, 144, 0.45)',
                          color: '#bae6fd',
                          border: '1px solid rgba(56, 189, 248, 0.35)',
                          padding: '1px 4px',
                          borderRadius: 4,
                          fontSize: 10.5,
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 2,
                        }}
                      >
                        <Bot size={10} aria-hidden="true" />
                        <span>BOT</span>
                      </span>
                    )}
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
        </div>

        {/* Dice Roll Histogram & Summary */}
        <div
          style={{
            marginBottom: 18,
            padding: 12,
            borderRadius: 10,
            background: 'rgba(0,0,0,0.22)',
            border: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              marginBottom: 8,
            }}
          >
            <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--parchment)' }}>
              Dice Roll Distribution
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, color: 'var(--text-muted)' }}>
              <span>
                Total: <strong style={{ color: 'var(--text-main)' }}>{totalRolls}</strong>
              </span>
              {mostRolledNums.length > 0 && (
                <span>
                  Most:{' '}
                  <strong style={{ color: '#fde047' }}>
                    {mostRolledNums.join(', ')} ({maxActual}×)
                  </strong>
                </span>
              )}
              <span>
                7s: <strong style={{ color: '#fca5a5' }}>{sevensCount}</strong> ({sevensPct}%)
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 108 }}>
            {rollNums.map((n) => {
              const count = gameState.stats.rollHistogram[n] ?? 0;
              const expected = (totalRolls * (EXPECTED_WEIGHTS[n] ?? 0)) / 36;
              const barH = count > 0 ? Math.max(5, Math.round((count / maxRollScale) * 76)) : 3;
              const expH = totalRolls > 0 ? Math.round((expected / maxRollScale) * 76) : 0;
              const actualPct = totalRolls > 0 ? ((count / totalRolls) * 100).toFixed(1) : '0.0';
              const expPct = (((EXPECTED_WEIGHTS[n] ?? 0) / 36) * 100).toFixed(1);
              return (
                <div
                  key={n}
                  style={{
                    flex: 1,
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 3,
                  }}
                  title={`Rolled ${n}: ${count}× (${actualPct}% vs ${expPct}% expected)`}
                >
                  <div style={{ fontSize: 12.5, color: count > 0 ? 'var(--text-main)' : 'var(--text-muted)', fontWeight: 700 }}>
                    {count}
                  </div>
                  <div
                    style={{
                      position: 'relative',
                      width: '100%',
                      height: 76,
                      display: 'flex',
                      alignItems: 'flex-end',
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        height: `${barH}px`,
                        background: n === 6 || n === 8 ? '#dc2626' : n === 7 ? '#7f1d1d' : '#eab308',
                        borderRadius: '4px 4px 0 0',
                        opacity: count > 0 ? 1 : 0.35,
                      }}
                    />
                    {totalRolls > 0 && (
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          bottom: `${expH}px`,
                          borderTop: '2px dashed rgba(255, 255, 255, 0.55)',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>{n}</div>
                </div>
              );
            })}
          </div>
          {totalRolls > 0 && (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 6, textAlign: 'right' }}>
              — — Dashed line marks expected probability
            </div>
          )}
        </div>

        {isSpectator ? (
          <div
            style={{
              textAlign: 'center',
              padding: '9px 12px',
              borderRadius: 8,
              background: 'rgba(0,0,0,0.24)',
              border: '1px solid rgba(255,255,255,0.1)',
              fontSize: 14.5,
              color: 'var(--text-muted)',
            }}
          >
            Spectating — the players can start a rematch when they are ready.
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', padding: '10px 16px', fontSize: 17 }}
            onClick={() => wsClient.send({ type: 'rematch' })}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>Play Rematch (Same Seats, New Board)</span>
          </button>
        )}
      </div>
    </div>
  );
};
