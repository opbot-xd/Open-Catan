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

  const occupiedSeatIndices = new Set(playersBySeat.map((p) => p.seatIndex));
  const emptySeatIndices = Array.from({ length: 6 }, (_, i) => i).filter(
    (idx) => !occupiedSeatIndices.has(idx),
  );

  const readyOrHostCount = playersBySeat.filter((p) => p.ready || p.isHost).length;
  const allReady =
    readyOrHostCount === playersBySeat.length &&
    playersBySeat.length >= gameState.settings.minPlayers;
  const canStart = isHost && allReady;
  const isPureRandom = !gameState.settings.balancedBoard;

  const copySeed = () => {
    void navigator.clipboard?.writeText(gameState.settings.boardSeed);
    addToast(`Copied seed: ${gameState.settings.boardSeed}`, 'success');
  };

  return (
    <div className="lobby-shell">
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 18, color: 'var(--parchment)' }}>Game Lobby</h2>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 9px',
              borderRadius: 999,
              background: 'rgba(0, 0, 0, 0.35)',
              border: '1px solid rgba(212, 168, 92, 0.28)',
              color: 'var(--parchment)',
            }}
          >
            Players {playersBySeat.length}/6
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 9px',
              borderRadius: 999,
              background: allReady ? 'rgba(21, 128, 61, 0.35)' : 'rgba(0, 0, 0, 0.35)',
              border: `1px solid ${allReady ? 'rgba(34, 197, 94, 0.6)' : 'rgba(255, 255, 255, 0.14)'}`,
              color: allReady ? '#86efac' : 'var(--text-muted)',
            }}
          >
            Ready {readyOrHostCount}/{playersBySeat.length}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {voiceBar}
          {isFullscreenSupported() && (
            <button
              className="btn"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={toggleAppFullscreen}
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? '🗗 Exit FS' : '⛶ Fullscreen'}
            </button>
          )}
          <button
            className="btn"
            style={{ padding: '6px 12px', fontSize: 12 }}
            onClick={() => wsClient.forgetRoom()}
            title="Leave room and clear saved token"
          >
            Leave
          </button>
        </div>
      </div>

      {/* Main 2-column dashboard: Left (Players + Rules + Action) | Right (Board Preview) */}
      <div className={isPureRandom ? 'lobby-main lobby-main--blind' : 'lobby-main'}>
        {/* Left Sidebar */}
        <div className="lobby-sidebar">
          <div className="lobby-scroll">
            {/* Players Panel */}
            <div
              className="wood-panel"
              style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0, fontSize: 15, color: 'var(--parchment)' }}>Players</h3>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Min {gameState.settings.minPlayers} to start
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {playersBySeat.map((player) => {
                  const isMe = player.id === selfId;
                  const inVoice = voicePeers.some((vp) => vp.playerId === player.id);
                  const speaking = !!speakingPeers[player.id];
                  const pal = COLOR_HEX[player.color];

                  return (
                    <div
                      key={player.id}
                      style={{
                        borderRadius: 10,
                        padding: '9px 10px',
                        background: isMe ? 'rgba(234, 179, 8, 0.08)' : 'rgba(0, 0, 0, 0.25)',
                        border: `1.5px solid ${isMe ? 'var(--gold)' : 'rgba(255,255,255,0.08)'}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 7,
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
                              style={{ padding: '4px 8px', width: '100%', fontWeight: 700, fontSize: 12 }}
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
                            <span
                              style={{
                                fontWeight: 700,
                                fontSize: 13,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {player.name}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, flexShrink: 0 }}>
                          {player.isHost && (
                            <span
                              style={{
                                background: '#854d0e',
                                color: '#fef08a',
                                padding: '2px 6px',
                                borderRadius: 6,
                                fontWeight: 700,
                                fontSize: 10,
                              }}
                            >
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
                                onClick={() =>
                                  isMe && !takenByOther && wsClient.send({ type: 'setColor', color: c })
                                }
                                title={takenByOther ? `${c} (taken)` : c}
                                style={{
                                  width: 21,
                                  height: 21,
                                  borderRadius: '50%',
                                  background: COLOR_HEX[c].fill,
                                  border: selected ? '2.5px solid #fde047' : '2px solid rgba(255,255,255,0.2)',
                                  opacity: takenByOther ? 0.25 : 1,
                                  cursor: isMe && !takenByOther ? 'pointer' : 'default',
                                  transform: selected ? 'scale(1.12)' : 'scale(1)',
                                  transition: 'transform 0.15s ease, opacity 0.15s ease',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: 10,
                                  color: c === 'white' ? '#0f172a' : '#ffffff',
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

              {emptySeatIndices.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {emptySeatIndices.map((seatIdx) => (
                    <div
                      key={`empty-${seatIdx}`}
                      style={{
                        border: '1px dashed rgba(212, 168, 92, 0.25)',
                        borderRadius: 8,
                        padding: '6px 8px',
                        textAlign: 'center',
                        color: 'var(--text-muted)',
                        fontSize: 11,
                      }}
                    >
                      Seat {seatIdx + 1} — Open
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Game Rules & Settings Panel */}
            <div
              className="wood-panel"
              style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0, fontSize: 15, color: 'var(--parchment)' }}>Game Rules</h3>
                {!isHost && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Host controls settings</span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span>Target VP</span>
                  <select
                    className="input"
                    style={{ padding: '5px 8px', fontSize: 12 }}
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
                    style={{ padding: '5px 8px', fontSize: 12 }}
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
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label className="lobby-toggle-chip">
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

                <label className="lobby-toggle-chip">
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
                  <span>Pure Random Seed</span>
                </label>
              </div>

              {isPureRandom && (
                <div
                  style={{
                    fontSize: 11,
                    color: '#fde047',
                    background: 'rgba(234, 179, 8, 0.1)',
                    border: '1px solid rgba(234, 179, 8, 0.28)',
                    borderRadius: 8,
                    padding: '6px 9px',
                  }}
                >
                  🎲 Board preview is hidden — a fresh random seed will be generated when the game starts.
                </div>
              )}

              {gameState.settings.sbpEnabled && (
                <div
                  style={{
                    padding: 8,
                    borderRadius: 8,
                    background: 'rgba(0, 0, 0, 0.22)',
                    border: '1px solid rgba(255, 255, 255, 0.07)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span>SBP Window</span>
                    <select
                      className="input"
                      style={{ padding: '4px 8px', fontSize: 12 }}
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
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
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
                      <span>Allow Dev Cards</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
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
                      <span>Maritime Trade</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Pinned Action Footer */}
          <div className="wood-panel" style={{ padding: 10 }}>
            {isHost ? (
              <button
                className="btn btn-primary"
                disabled={!canStart}
                onClick={() => {
                  requestAppFullscreen();
                  wsClient.send({ type: 'startGame' });
                }}
                style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
              >
                {playersBySeat.length < gameState.settings.minPlayers
                  ? `Need at least ${gameState.settings.minPlayers} players`
                  : !canStart
                    ? 'Waiting for everyone to Ready…'
                    : 'Start Game'}
              </button>
            ) : self ? (
              <button
                className={`btn ${self.ready ? 'btn-success' : 'btn-primary'}`}
                onClick={() => {
                  if (!self.ready) requestAppFullscreen();
                  wsClient.send({ type: 'ready', ready: !self.ready });
                }}
                style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
              >
                {self.ready ? '✓ Ready — Waiting for Host' : 'Mark Ready'}
              </button>
            ) : null}
          </div>
        </div>

        {/* Right: Full-Height Live Board Preview (hidden in blind Pure Random Seed mode) */}
        {!isPureRandom && (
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
        )}
      </div>
    </div>
  );
};
