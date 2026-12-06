import React, { useState } from 'react';
import { Layers, ScrollText, Shield, Star, Trophy } from 'lucide-react';
import type { ClientGameState, DevCardType, PublicPlayerState } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { DEV_CARD_META } from '../../utils/devCards.js';
import { DevCardIcon } from '../common/DevCardIcon.js';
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

const DEV_TYPE_ORDER: DevCardType[] = ['knight', 'vp', 'roadBuilding', 'yearOfPlenty', 'monopoly'];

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
      aria-label="Players and development cards"
      style={{
        position: 'relative',
        width: '100%',
        padding: '10px 11px',
        borderBottom: '1px solid rgba(212, 168, 92, 0.24)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        flexShrink: 0,
        maxHeight: '48%',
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
          flexShrink: 0,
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

          const playedEntries = PLAYED_DEV_META.filter(
            (m) => (p.playedDevCards?.[m.type] ?? 0) > 0,
          );
          const hasDevActivity = p.devCardCount > 0 || playedEntries.length > 0;

          const selfHeldCounts: Partial<Record<DevCardType, number>> = {};
          if (pId === selfId && gameState.self) {
            for (const c of gameState.self.devCards) {
              selfHeldCounts[c.type] = (selfHeldCounts[c.type] ?? 0) + 1;
            }
          }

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
                fontSize: 13,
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
                          fontSize: 9.5,
                          fontWeight: 700,
                          color: '#fca5a5',
                        }}
                      >
                        Offline
                      </span>
                    )}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11.5,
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

              {/* Second Row: Visual Dev Card Strip */}
              {hasDevActivity && (
                <button
                  type="button"
                  onClick={() => setShowUsedDevs((v) => !v)}
                  aria-expanded={showUsedDevs}
                  aria-label={`Inspect ${p.name}'s development cards (${p.devCardCount} held)`}
                  title="Click to inspect all held & played Development Cards"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 4,
                    padding: '3px 4px',
                    margin: '0 -2px',
                    background: 'rgba(0,0,0,0.22)',
                    border: '1px solid rgba(212, 168, 92, 0.14)',
                    borderRadius: 6,
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: 'calc(100% + 4px)',
                  }}
                >
                  {p.devCardCount > 0 && pId === selfId && gameState.self && (
                    <>
                      {DEV_TYPE_ORDER.map((type) => {
                        const cnt = selfHeldCounts[type] ?? 0;
                        if (cnt <= 0) return null;
                        const meta = DEV_CARD_META[type];
                        return (
                          <span
                            key={`held-${type}`}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3,
                              padding: '1px 5px',
                              borderRadius: 4,
                              background: meta.badgeBg,
                              border: `1px solid ${meta.accent}66`,
                              color: '#f8fafc',
                              fontSize: 10,
                              fontWeight: 700,
                            }}
                          >
                            <DevCardIcon type={type} size={10} color={meta.accent} />
                            <span>{meta.shortLabel}</span>
                            {cnt > 1 && <strong style={{ color: '#fde047' }}>×{cnt}</strong>}
                          </span>
                        );
                      })}
                    </>
                  )}

                  {p.devCardCount > 0 && pId !== selfId && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        paddingRight: 2,
                      }}
                    >
                      <span
                        style={{
                          position: 'relative',
                          display: 'inline-flex',
                          alignItems: 'center',
                          height: 21,
                          width: 14 + (Math.min(4, p.devCardCount) - 1) * 6,
                        }}
                      >
                        {Array.from({ length: Math.min(4, p.devCardCount) }).map((_, idx) => {
                          const total = Math.min(4, p.devCardCount);
                          const angle = total === 1 ? 0 : -8 + (16 / (total - 1)) * idx;
                          return (
                            <img
                              key={idx}
                              src={assetManager.getUrl('dev_back')}
                              alt="Hidden Development Card"
                              style={{
                                position: 'absolute',
                                left: idx * 6,
                                top: 0,
                                width: 14,
                                height: 20,
                                objectFit: 'cover',
                                borderRadius: 2,
                                border: '1px solid rgba(212, 168, 92, 0.5)',
                                transform: `rotate(${angle}deg)`,
                                boxShadow: '0 1px 3px rgba(0,0,0,0.6)',
                              }}
                            />
                          );
                        })}
                      </span>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          color: '#e2e8f0',
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: 'rgba(255,255,255,0.08)',
                          border: '1px solid rgba(255,255,255,0.14)',
                        }}
                      >
                        {p.devCardCount} held
                      </span>
                    </span>
                  )}

                  {playedEntries.map((m) => {
                    const count = p.playedDevCards[m.type];
                    const meta = DEV_CARD_META[m.type];
                    return (
                      <span
                        key={`played-${m.type}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: 'rgba(15, 11, 8, 0.72)',
                          border: `1px solid ${meta.accent}55`,
                          color: '#cbd5e1',
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                        title={`Played ${m.label}: ${count}`}
                      >
                        <DevCardIcon type={m.type} size={10} color={meta.accent} />
                        <span>{m.short}</span>
                        <strong style={{ color: meta.accent }}>×{count}</strong>
                      </span>
                    );
                  })}
                </button>
              )}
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
            marginTop: 4,
            padding: '5px 9px',
            fontSize: 11.5,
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
