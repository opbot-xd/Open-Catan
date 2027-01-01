import React, { useState } from 'react';
import { Bot, Layers, ScrollText, Shield, Sparkles, Star, Trophy } from 'lucide-react';
import type { ClientGameState, PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';
import { UsedDevCardsPopover } from './UsedDevCardsPopover.js';

interface PlayersHudProps {
  gameState: ClientGameState;
  selfId: string | null;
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
  const botThinkingById = useGameStore((s) => s.botThinkingById);
  const botBanterById = useGameStore((s) => s.botBanterById);

  const largestArmyHolderPlayer = gameState.largestArmyHolder
    ? gameState.players[gameState.largestArmyHolder]
    : null;
  const longestRoadHolderPlayer = gameState.longestRoadHolder
    ? gameState.players[gameState.longestRoadHolder]
    : null;

  const totalHeldDevsAcrossTable = gameState.turnOrder.reduce(
    (sum, pId) => sum + (gameState.players[pId]?.devCardCount ?? 0),
    0,
  );
  const totalUsedDevsAcrossTable = gameState.turnOrder.reduce((sum, pId) => {
    const used = gameState.players[pId]?.playedDevCards;
    if (!used) return sum;
    return sum + used.knight + used.roadBuilding + used.yearOfPlenty + used.monopoly;
  }, 0);

  return (
    <section
      className="wood-panel players-hud-panel"
      aria-label="Players and development cards"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          paddingBottom: 6,
          borderBottom: '1px solid rgba(212, 168, 92, 0.22)',
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--parchment)' }}>
          Players
        </span>
        <span
          style={{
            fontSize: 13,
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

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          overflowY: 'auto',
          minHeight: 0,
          paddingRight: 2,
        }}
      >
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
                flexDirection: 'column',
                gap: 5,
                padding: '6px 9px',
                borderRadius: 8,
                border: `1.5px solid ${isAct ? '#fde047' : 'rgba(255,255,255,0.08)'}`,
                background: isAct ? 'rgba(234, 179, 8, 0.16)' : 'rgba(0,0,0,0.22)',
                fontSize: 14,
              }}
            >
              {/* Top Row */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                  <PlayerColorDot color={p.color} size={11} />
                  {pId === selfId && editingName ? (
                    <input
                      className="input"
                      aria-label="Edit player name"
                      style={{ padding: '2px 6px', width: 116, fontSize: 14 }}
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
                  ) : pId === selfId ? (
                    <button
                      type="button"
                      onClick={() => setEditingName(true)}
                      title="Click to rename"
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        color: 'inherit',
                        font: 'inherit',
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      {p.name} (You)
                    </button>
                  ) : (
                    <span
                      style={{
                        fontWeight: isAct ? 700 : 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {p.name}
                    </span>
                  )}
                  {p.isBot ? (
                    <span
                      title={
                        p.botKind === 'llm'
                          ? 'Gemini Reasoning LLM Bot'
                          : 'Smart Heuristic AI Bot'
                      }
                      style={{
                        background:
                          p.botKind === 'llm'
                            ? 'rgba(126, 34, 206, 0.5)'
                            : 'rgba(14, 116, 144, 0.45)',
                        color: p.botKind === 'llm' ? '#f3e8ff' : '#bae6fd',
                        border:
                          p.botKind === 'llm'
                            ? '1px solid rgba(192, 132, 252, 0.5)'
                            : '1px solid rgba(56, 189, 248, 0.35)',
                        padding: '1px 4px',
                        borderRadius: 4,
                        fontSize: 10.5,
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                        flexShrink: 0,
                      }}
                    >
                      {p.botKind === 'llm' ? (
                        <>
                          <Sparkles size={10} aria-hidden="true" />
                          <span>AI</span>
                        </>
                      ) : (
                        <>
                          <Bot size={10} aria-hidden="true" />
                          <span>BOT</span>
                        </>
                      )}
                    </span>
                  ) : (
                    <span
                      aria-label={p.connected ? 'Online' : 'Offline'}
                      title={p.connected ? 'Online' : 'Offline'}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        flexShrink: 0,
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: p.connected ? '#22c55e' : '#ef4444',
                          display: 'inline-block',
                        }}
                      />
                      {!p.connected && (
                        <span
                          style={{
                            fontSize: 11.5,
                            fontWeight: 700,
                            color: '#fca5a5',
                          }}
                        >
                          Offline
                        </span>
                      )}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 13,
                    flexShrink: 0,
                  }}
                >
                  <span
                    style={{
                      color: '#cbd5e1',
                      fontWeight: 700,
                      padding: '1px 5px',
                      borderRadius: 4,
                      background: 'rgba(255,255,255,0.06)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                    }}
                    title={`Resource cards in hand: ${p.resourceCount}`}
                  >
                    <Layers size={11} aria-hidden="true" />
                    <span>{p.resourceCount}</span>
                  </span>
                  <span
                    style={{
                      color: '#fde68a',
                      fontWeight: 700,
                      padding: '1px 5px',
                      borderRadius: 4,
                      background: 'rgba(234, 179, 8, 0.1)',
                      border: '1px solid rgba(212, 168, 92, 0.28)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                    }}
                    title={`Development cards in hand: ${p.devCardCount}`}
                  >
                    <ScrollText size={12} aria-hidden="true" />
                    <span>{p.devCardCount}</span>
                  </span>
                  <span
                    style={{
                      color: '#fde047',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                    }}
                    title={
                      pId === selfId && myHiddenVP > 0
                        ? `Public VP: ${publicVP} (+${myHiddenVP} hidden VP cards)`
                        : 'Public Victory Points (excludes hidden dev card VPs)'
                    }
                  >
                    <Star size={11} fill="#fde047" color="#fde047" aria-hidden="true" />
                    <span>
                      {publicVP}
                      {pId === selfId && myHiddenVP > 0 ? `+${myHiddenVP}` : ''}
                    </span>
                  </span>
                  {gameState.longestRoadHolder === pId && (
                    <span
                      title="Longest Road"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#fde047', fontWeight: 700 }}
                    >
                      <Trophy size={11} aria-hidden="true" />
                      <span>LR</span>
                    </span>
                  )}
                  {gameState.largestArmyHolder === pId && (
                    <span
                      title="Largest Army"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#fde047', fontWeight: 700 }}
                    >
                      <Shield size={11} aria-hidden="true" />
                      <span>LA</span>
                    </span>
                  )}
                  {isAct && remainingSec !== null && (
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 800,
                        color: remainingSec <= 10 ? '#f87171' : '#fde047',
                      }}
                    >
                      {remainingSec}s
                    </span>
                  )}
                </div>
              </div>
              {botThinkingById[pId] && (
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    color: '#e9d5ff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    opacity: 0.9,
                  }}
                >
                  <Sparkles size={11} aria-hidden="true" />
                  <span>Thinking…</span>
                </div>
              )}
              {!botThinkingById[pId] && botBanterById[pId] && (
                <div
                  style={{
                    fontSize: 11.5,
                    fontStyle: 'italic',
                    color: '#ddd6fe',
                    lineHeight: 1.25,
                    padding: '2px 6px',
                    borderRadius: 5,
                    background: 'rgba(107, 33, 168, 0.25)',
                    borderLeft: '2px solid rgba(192, 132, 252, 0.65)',
                  }}
                >
                  “{botBanterById[pId].text}”
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Largest Army & Longest Road Summary */}
      <div
        style={{
          marginTop: 2,
          paddingTop: 7,
          borderTop: '1px solid rgba(212, 168, 92, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          fontSize: 13,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span
            style={{
              color: 'var(--text-muted)',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Shield size={13} color="var(--gold)" aria-hidden="true" />
            <span>Largest Army</span>
          </span>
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
          <span
            style={{
              color: 'var(--text-muted)',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Trophy size={13} color="var(--gold)" aria-hidden="true" />
            <span>Longest Road</span>
          </span>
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
          aria-expanded={showUsedDevs}
          className={`btn ${showUsedDevs ? 'btn-primary' : ''}`}
          style={{
            marginTop: 3,
            padding: '6px 9px',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
          onClick={() => setShowUsedDevs((v) => !v)}
          title="View all held & played Development Cards per player (opponent held cards stay face-down)"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <ScrollText size={13} aria-hidden="true" />
            <span>Dev Cards Overview</span>
          </span>
          <span style={{ fontWeight: 800 }}>
            {totalHeldDevsAcrossTable} held · {totalUsedDevsAcrossTable} played{' '}
            {showUsedDevs ? '◂' : '▸'}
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
    </section>
  );
};
