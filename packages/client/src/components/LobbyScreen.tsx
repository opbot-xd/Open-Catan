import React, { useEffect, useState } from 'react';
import {
  DEV_DECK_COMPOSITION,
  MAX_PLAYERS,
  PLAYER_COLORS,
  type DevCardType,
  type PlayerColor,
} from '@catan/shared';
import { assetManager } from '../assets/assetManager.js';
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

const LOBBY_DEV_DECK_ITEMS: Array<{ type: DevCardType; label: string }> = [
  { type: 'knight', label: 'Knight' },
  { type: 'vp', label: 'Victory Point' },
  { type: 'roadBuilding', label: 'Road Building' },
  { type: 'yearOfPlenty', label: 'Year of Plenty' },
  { type: 'monopoly', label: 'Monopoly' },
];

export const LobbyScreen: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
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
  const emptySeatIndices = Array.from({ length: MAX_PLAYERS }, (_, i) => i).filter(
    (idx) => !occupiedSeatIndices.has(idx),
  );

  const readyOrHostCount = playersBySeat.filter((p) => p.ready || p.isHost).length;
  const allReady =
    readyOrHostCount === playersBySeat.length &&
    playersBySeat.length >= gameState.settings.minPlayers;
  const canStart = isHost && allReady;

  const copySeed = () => {
    void navigator.clipboard?.writeText(gameState.settings.boardSeed);
    addToast(`Copied seed: ${gameState.settings.boardSeed}`, 'success');
  };

  return (
    <div className="lobby-shell">
      {/* Top header */}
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
            Players {playersBySeat.length}/{MAX_PLAYERS}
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
      <div className="lobby-main">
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
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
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

              {(() => {
                const canEnableSbp = playersBySeat.length >= 4;
                const sbpChecked = canEnableSbp && gameState.settings.sbpEnabled;
                return (
                  <>
                    <label
                      className="lobby-toggle-chip"
                      style={{ opacity: canEnableSbp ? 1 : 0.55 }}
                      title={
                        canEnableSbp
                          ? 'Only the player 3 seats clockwise from the roller gets a Special Building window'
                          : 'Special Building Phase requires at least 4 players'
                      }
                    >
                      <input
                        type="checkbox"
                        disabled={!isHost || !canEnableSbp}
                        checked={sbpChecked}
                        onChange={(e) =>
                          wsClient.send({
                            type: 'lobbySettings',
                            settings: { sbpEnabled: e.target.checked },
                          })
                        }
                      />
                      <span>
                        Special Building Phase (4+ Players)
                        {!canEnableSbp && (
                          <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                            {' '}
                            · Need 4+ players
                          </span>
                        )}
                      </span>
                    </label>

                    {sbpChecked && (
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
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                          Only the player 3 seats clockwise from the dice roller gets an SBP window (Build, Buy &amp; Play Dev Cards, Bank / Harbor Trade — no player trades).
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Development Deck Info Box */}
            {(() => {
              const totalDevCards = LOBBY_DEV_DECK_ITEMS.reduce(
                (sum, item) => sum + DEV_DECK_COMPOSITION[item.type],
                0,
              );
              return (
                <div
                  className="wood-panel"
                  style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: 15, color: 'var(--parchment)' }}>
                      Development Deck
                    </h3>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'rgba(234, 179, 8, 0.14)',
                        border: '1px solid rgba(234, 179, 8, 0.35)',
                        color: '#fde047',
                      }}
                    >
                      {totalDevCards} cards
                    </span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {LOBBY_DEV_DECK_ITEMS.map((item) => (
                      <div
                        key={item.type}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '5px 8px',
                          borderRadius: 7,
                          background: 'rgba(0, 0, 0, 0.25)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                          fontSize: 12,
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <img
                            src={assetManager.getUrl(`dev_${item.type}`)}
                            alt={item.label}
                            style={{
                              width: 18,
                              height: 25,
                              objectFit: 'cover',
                              borderRadius: 3,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                        </span>
                        <strong style={{ color: '#fde047', flexShrink: 0 }}>
                          ×{DEV_DECK_COMPOSITION[item.type]}
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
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
              <div>
                {self.ready && (
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#86efac',
                      textAlign: 'center',
                      marginBottom: 6,
                    }}
                  >
                    ✓ Ready — Waiting for Host to start…
                  </div>
                )}
                <button
                  className={`btn ${self.ready ? 'btn-danger' : 'btn-success'}`}
                  onClick={() => {
                    if (!self.ready) requestAppFullscreen();
                    wsClient.send({ type: 'ready', ready: !self.ready });
                  }}
                  style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
                >
                  {self.ready ? 'Unready' : 'Ready'}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Full-Height Live Board Preview */}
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
      </div>
    </div>
  );
};
