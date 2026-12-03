import React, { useEffect, useState } from 'react';
import { PLAYER_COLORS, type PlayerColor } from '@catan/shared';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import {
  isFullscreenSupported,
  isInFullscreen,
  requestAppFullscreen,
  subscribeFullscreen,
  toggleAppFullscreen,
} from '../utils/fullscreen.js';
import { CatanBoard, COLOR_HEX } from './board/CatanBoard.js';

interface LobbyScreenProps {
  voiceBar: React.ReactNode;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({ voiceBar }) => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const voicePeers = useGameStore((s) => s.voicePeers);
  const speakingPeers = useGameStore((s) => s.speakingPeers);
  const addToast = useGameStore((s) => s.addToast);

  const [seedInput, setSeedInput] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(() => isInFullscreen());

  useEffect(() => subscribeFullscreen(setIsFullscreen), []);

  if (!gameState || !selfId) return null;
  const self = gameState.players[selfId];
  const isHost = self?.isHost ?? false;

  const playersBySeat = Object.values(gameState.players).sort(
    (a, b) => a.seatIndex - b.seatIndex,
  );
  const colorTakenBy = new Map<PlayerColor, string>();
  for (const p of playersBySeat) {
    colorTakenBy.set(p.color, p.id);
  }

  const readyOrHostCount = playersBySeat.filter((p) => p.ready || p.isHost).length;
  const canStart =
    isHost &&
    playersBySeat.length >= gameState.settings.minPlayers &&
    playersBySeat.every((p) => p.ready || p.isHost);

  const copySeed = () => {
    void navigator.clipboard?.writeText(gameState.settings.boardSeed);
    addToast(`Copied seed: ${gameState.settings.boardSeed}`, 'success');
  };

  return (
    <div
      style={{
        height: '100%',
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        padding: 14,
        gap: 12,
        overflow: 'auto',
      }}
    >
      {/* Top header + Voice Bar */}
      <div
        className="wood-panel"
        style={{
          padding: '10px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 18, color: 'var(--parchment)' }}>
            Game Lobby ({playersBySeat.length}/6)
          </h2>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Min players: {gameState.settings.minPlayers} · Ready: {readyOrHostCount}/{playersBySeat.length}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {voiceBar}
          {isFullscreenSupported() && (
            <button
              className="btn"
              onClick={toggleAppFullscreen}
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? '🗗 Exit FS' : '⛶ Fullscreen'}
            </button>
          )}
          <button
            className="btn"
            onClick={() => wsClient.forgetRoom()}
            title="Leave room and clear saved token"
          >
            Leave
          </button>
        </div>
      </div>

      {/* Main content: Left (Settings + 6 Seats) | Right (Full-height Live Board Preview) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(350px, 440px) 1fr',
          gap: 12,
          minHeight: 0,
        }}
      >
        {/* Left: Host Settings + 6 Seat Cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0, overflowY: 'auto' }}>
          <div className="wood-panel" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: 15, color: 'var(--parchment)' }}>Game Rules & Settings</h3>
              {!isHost && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Host controls settings</span>}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span>Target VP</span>
                <select
                  className="input"
                  disabled={!isHost}
                  value={gameState.settings.targetVP}
                  onChange={(e) =>
                    wsClient.send({
                      type: 'lobbySettings',
                      settings: { targetVP: Number(e.target.value) },
                    })
                  }
                >
                  {[8, 9, 10, 11, 12].map((vp) => (
                    <option key={vp} value={vp}>
                      {vp} VP
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span>Turn Timer</span>
                <select
                  className="input"
                  disabled={!isHost}
                  value={gameState.settings.turnTimerSec}
                  onChange={(e) =>
                    wsClient.send({
                      type: 'lobbySettings',
                      settings: { turnTimerSec: Number(e.target.value) as 0 | 60 | 90 | 120 },
                    })
                  }
                >
                  <option value={0}>Off</option>
                  <option value={60}>60s</option>
                  <option value={90}>90s</option>
                  <option value={120}>120s</option>
                </select>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={gameState.settings.sbpEnabled}
                  onChange={(e) =>
                    wsClient.send({
                      type: 'lobbySettings',
                      settings: { sbpEnabled: e.target.checked },
                    })
                  }
                />
                <span>Special Building Phase</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={!gameState.settings.balancedBoard}
                  onChange={(e) =>
                    wsClient.send({
                      type: 'lobbySettings',
                      settings: { balancedBoard: !e.target.checked },
                    })
                  }
                />
                <span>Pure Random Board</span>
              </label>

              {gameState.settings.sbpEnabled && (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="checkbox"
                      disabled={!isHost}
                      checked={gameState.settings.sbpAllowPlayDevCards}
                      onChange={(e) =>
                        wsClient.send({
                          type: 'lobbySettings',
                          settings: { sbpAllowPlayDevCards: e.target.checked },
                        })
                      }
                    />
                    <span>SBP: Allow Dev Cards</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="checkbox"
                      disabled={!isHost}
                      checked={gameState.settings.sbpAllowMaritime}
                      onChange={(e) =>
                        wsClient.send({
                          type: 'lobbySettings',
                          settings: { sbpAllowMaritime: e.target.checked },
                        })
                      }
                    />
                    <span>SBP: Maritime Trade</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span>SBP Window</span>
                    <select
                      className="input"
                      disabled={!isHost}
                      value={gameState.settings.sbpDurationSec}
                      onChange={(e) =>
                        wsClient.send({
                          type: 'lobbySettings',
                          settings: { sbpDurationSec: Number(e.target.value) },
                        })
                      }
                    >
                      {[15, 20, 30, 45, 60, 90].map((s) => (
                        <option key={s} value={s}>
                          {s}s
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>

            {isHost && (
              <button
                className="btn btn-primary"
                disabled={!canStart}
                onClick={() => {
                  requestAppFullscreen();
                  wsClient.send({ type: 'startGame' });
                }}
                style={{ padding: '10px 16px', fontSize: 14, marginTop: 2 }}
              >
                {playersBySeat.length < gameState.settings.minPlayers
                  ? `Need at least ${gameState.settings.minPlayers} players`
                  : !canStart
                    ? 'Waiting for everyone to Ready…'
                    : 'Start Game'}
              </button>
            )}
          </div>

          <div className="wood-panel" style={{ padding: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
              {Array.from({ length: 6 }, (_, seatIdx) => {
                const player = playersBySeat.find((p) => p.seatIndex === seatIdx);
                if (!player) {
                  return (
                    <div
                      key={`empty-${seatIdx}`}
                      style={{
                        border: '1px dashed rgba(212, 168, 92, 0.25)',
                        borderRadius: 10,
                        padding: '10px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--text-muted)',
                        fontSize: 12,
                      }}
                    >
                      Seat {seatIdx + 1} — Waiting for friend…
                    </div>
                  );
                }

                const isMe = player.id === selfId;
                const inVoice = voicePeers.some((vp) => vp.playerId === player.id);
                const speaking = !!speakingPeers[player.id];
                const pal = COLOR_HEX[player.color];

                return (
                  <div
                    key={player.id}
                    style={{
                      borderRadius: 10,
                      padding: 10,
                      background: isMe ? 'rgba(234, 179, 8, 0.08)' : 'rgba(0, 0, 0, 0.25)',
                      border: `2px solid ${isMe ? 'var(--gold)' : 'rgba(255,255,255,0.08)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: pal.fill,
                            border: `2px solid ${pal.stroke}`,
                            boxShadow: speaking ? '0 0 0 3px #22c55e' : undefined,
                            flexShrink: 0,
                          }}
                        />
                        {isMe ? (
                          <input
                            className="input"
                            style={{ padding: '4px 8px', width: '100%', fontWeight: 700 }}
                            defaultValue={player.name}
                            maxLength={24}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v && v !== player.name) {
                                wsClient.send({ type: 'setName', name: v });
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                          />
                        ) : (
                          <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {player.name}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                        {player.isHost && (
                          <span style={{ background: '#854d0e', color: '#fef08a', padding: '2px 6px', borderRadius: 6, fontWeight: 700 }}>
                            HOST
                          </span>
                        )}
                        <span
                          title={player.connected ? 'Connected' : 'Disconnected'}
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: player.connected ? '#22c55e' : '#ef4444',
                          }}
                        />
                        {inVoice && <span title="In Voice">🎙️</span>}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        {PLAYER_COLORS.map((c) => {
                          const holderId = colorTakenBy.get(c);
                          const takenByOther = holderId !== undefined && holderId !== player.id;
                          const selected = player.color === c;
                          return (
                            <button
                              key={c}
                              type="button"
                              disabled={!isMe || takenByOther}
                              onClick={() => isMe && !takenByOther && wsClient.send({ type: 'setColor', color: c })}
                              title={takenByOther ? `${c} (taken)` : c}
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: '50%',
                                background: COLOR_HEX[c].fill,
                                border: selected ? '3px solid #fde047' : '2px solid rgba(255,255,255,0.2)',
                                opacity: takenByOther ? 0.25 : 1,
                                cursor: isMe && !takenByOther ? 'pointer' : 'default',
                                transform: selected ? 'scale(1.12)' : 'scale(1)',
                                transition: 'transform 0.15s ease, opacity 0.15s ease',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: 10,
                                color: '#fff',
                              }}
                            >
                              {takenByOther ? '🔒' : selected ? '✓' : ''}
                            </button>
                          );
                        })}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isMe ? (
                          <button
                            className={`btn ${player.ready ? 'btn-success' : ''}`}
                            onClick={() => {
                              if (!player.ready) requestAppFullscreen();
                              wsClient.send({ type: 'ready', ready: !player.ready });
                            }}
                            style={{ padding: '4px 10px', fontSize: 11 }}
                          >
                            {player.ready ? '✓ Ready' : 'Ready'}
                          </button>
                        ) : (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              color: player.ready || player.isHost ? '#4ade80' : 'var(--text-muted)',
                            }}
                          >
                            {player.ready || player.isHost ? '✓ Ready' : 'Not ready'}
                          </span>
                        )}

                        {!player.connected && (
                          <button
                            className="btn btn-danger"
                            style={{ padding: '3px 7px', fontSize: 11 }}
                            onClick={() => wsClient.send({ type: 'kickSeat', seatId: player.id })}
                          >
                            Free Seat
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Full-Height Live Board Preview */}
        <div className="game-board-area" style={{ minHeight: 420, display: 'flex', flexDirection: 'column', position: 'relative' }}>
          <div
            className="wood-panel"
            style={{
              position: 'absolute',
              top: 10,
              left: 10,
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
            <button className="btn" style={{ padding: '3px 8px', fontSize: 11 }} onClick={copySeed}>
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
      </div>
    </div>
  );
};
