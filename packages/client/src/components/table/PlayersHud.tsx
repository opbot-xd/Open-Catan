import React, { useState } from 'react';
import type { ClientGameState, PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';
import { PLAYED_DEV_META, UsedDevCardsPopover } from './UsedDevCardsPopover.js';

interface PlayersHudProps {
  gameState: ClientGameState;
  selfId: string;
  activeId: string | null;
  activePlayer: PublicPlayerState | null;
  isMe: boolean;
  myTotalVP: number;
  remainingSec: number | null;
}

export const PlayersHud: React.FC<PlayersHudProps> = ({
  gameState,
  selfId,
  activeId,
  activePlayer,
  isMe,
  myTotalVP,
  remainingSec,
}) => {
  const [showUsedDevs, setShowUsedDevs] = useState(false);
  const [editingName, setEditingName] = useState(false);

  const largestArmyHolderPlayer = gameState.largestArmyHolder
    ? gameState.players[gameState.largestArmyHolder]
    : null;
  const longestRoadHolderPlayer = gameState.longestRoadHolder
    ? gameState.players[gameState.longestRoadHolder]
    : null;
  const totalUsedDevsAcrossTable = gameState.turnOrder.reduce((sum, pId) => {
    const used = gameState.players[pId]?.playedDevCards;
    if (!used) return sum;
    return sum + used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly;
  }, 0);

  return (
    <div
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 12,
        left: 12,
        width: 274,
        padding: '9px 11px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        zIndex: 25,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          paddingBottom: 4,
          borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
        }}
      >
        <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--parchment)' }}>
          Players
        </span>
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            color: isMe ? '#fde047' : 'var(--text-muted)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {gameState.phase === 'gameover'
            ? 'Game Over'
            : `${isMe ? 'Your Turn' : activePlayer?.name ?? 'Turn'}${remainingSec !== null ? ` · ${remainingSec}s` : ''}`}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {gameState.turnOrder.map((pId) => {
          const p = gameState.players[pId];
          if (!p) return null;
          const isAct = pId === activeId;
          const publicVP =
            p.pieces.settlements.length +
            p.pieces.cities.length * 2 +
            (gameState.longestRoadHolder === pId ? 2 : 0) +
            (gameState.largestArmyHolder === pId ? 2 : 0);
          const myHiddenVP = pId === selfId ? Math.max(0, myTotalVP - publicVP) : 0;

          return (
            <div
              key={pId}
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                padding: '5px 9px',
                borderRadius: 7,
                border: `1.5px solid ${isAct ? '#fde047' : 'rgba(255,255,255,0.08)'}`,
                background: isAct ? 'rgba(234, 179, 8, 0.16)' : 'rgba(0,0,0,0.22)',
                fontSize: 13,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                <PlayerColorDot color={p.color} size={11} />
                {pId === selfId && editingName ? (
                  <input
                    className="input"
                    style={{ padding: '1px 4px', width: 100, fontSize: 12 }}
                    defaultValue={p.name}
                    autoFocus
                    maxLength={24}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== p.name) wsClient.send({ type: 'setName', name: v });
                      setEditingName(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                  />
                ) : (
                  <span
                    style={{
                      fontWeight: isAct || pId === selfId ? 700 : 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      cursor: pId === selfId ? 'pointer' : undefined,
                    }}
                    onClick={() => pId === selfId && setEditingName(true)}
                    title={pId === selfId ? 'Click to rename' : undefined}
                  >
                    {p.name}{pId === selfId ? ' (You)' : ''}
                  </span>
                )}
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: p.connected ? '#22c55e' : '#ef4444',
                    flexShrink: 0,
                  }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, flexShrink: 0 }}>
                <span
                  style={{ color: '#fde047', fontWeight: 800 }}
                  title={
                    pId === selfId && myHiddenVP > 0
                      ? `Public VP: ${publicVP} (+${myHiddenVP} hidden VP cards)`
                      : 'Public Victory Points (excludes hidden dev card VPs)'
                  }
                >
                  ★{publicVP}
                  {pId === selfId && myHiddenVP > 0 ? `+${myHiddenVP}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setShowUsedDevs((v) => !v)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: '#cbd5e1',
                    fontWeight: 700,
                    fontSize: 'inherit',
                  }}
                  title={(() => {
                    const usedSummary = PLAYED_DEV_META.filter(
                      (m) => (p.playedDevCards?.[m.type] ?? 0) > 0,
                    )
                      .map((m) => `${m.label} ×${p.playedDevCards[m.type]}`)
                      .join(', ');
                    return `Held: ${p.devCardCount} · Used: ${usedSummary || 'none'} (click to view all)`;
                  })()}
                >
                  📜{p.devCardCount}
                </button>
                {gameState.longestRoadHolder === pId && <span title="Longest Road">🏆LR</span>}
                {gameState.largestArmyHolder === pId && <span title="Largest Army">🛡️LA</span>}
                {isAct && remainingSec !== null && (
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 800,
                      color: remainingSec <= 10 ? '#f87171' : '#fde047',
                    }}
                  >
                    {remainingSec}s
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Largest Army & Longest Road Summary */}
      <div
        style={{
          marginTop: 2,
          paddingTop: 6,
          borderTop: '1px solid rgba(212, 168, 92, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          fontSize: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>🛡️ Largest Army</span>
          {largestArmyHolderPlayer ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#fde047' }}>
              <PlayerColorDot color={largestArmyHolderPlayer.color} size={8} />
              <span>
                {largestArmyHolderPlayer.name} ({gameState.largestArmyCount})
              </span>
            </span>
          ) : (
            <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>N/A</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>🏆 Longest Road</span>
          {longestRoadHolderPlayer ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#fde047' }}>
              <PlayerColorDot color={longestRoadHolderPlayer.color} size={8} />
              <span>
                {longestRoadHolderPlayer.name} ({gameState.longestRoadLength})
              </span>
            </span>
          ) : (
            <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>N/A</span>
          )}
        </div>
        <button
          type="button"
          className={`btn ${showUsedDevs ? 'btn-primary' : ''}`}
          style={{
            marginTop: 4,
            padding: '4px 8px',
            fontSize: 11.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
          onClick={() => setShowUsedDevs((v) => !v)}
          title="View all played Development Cards per player (Victory Points stay hidden)"
        >
          <span>📜 Used Dev Cards</span>
          <span style={{ fontWeight: 800 }}>
            {totalUsedDevsAcrossTable} {showUsedDevs ? '◂' : '▸'}
          </span>
        </button>
      </div>

      {showUsedDevs && (
        <UsedDevCardsPopover
          gameState={gameState}
          selfId={selfId}
          onClose={() => setShowUsedDevs(false)}
        />
      )}
    </div>
  );
};
