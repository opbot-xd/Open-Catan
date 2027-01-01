import React from 'react';
import { Bot, Check, Lock, Plus, Sparkles, X } from 'lucide-react';
import {
  MAX_PLAYERS,
  PLAYER_COLORS,
  type PlayerColor,
  type PublicPlayerState,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { requestAppFullscreen } from '../../utils/fullscreen.js';
import { COLOR_HEX } from '../../utils/playerColors.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface LobbyPlayersPanelProps {
  playersBySeat: PublicPlayerState[];
  selfId: string | null;
  minPlayers: number;
  isHost?: boolean;
  isSpectator?: boolean;
  llmBotsAvailable?: boolean;
  maxLlmBots?: number;
}

export const LobbyPlayersPanel: React.FC<LobbyPlayersPanelProps> = ({
  playersBySeat,
  selfId,
  minPlayers,
  isHost = false,
  isSpectator = false,
  llmBotsAvailable = false,
  maxLlmBots = 2,
}) => {
  const currentLlmBots = playersBySeat.filter((p) => p.isBot && p.botKind === 'llm').length;
  const canAddLlmBot = llmBotsAvailable && currentLlmBots < maxLlmBots;
  const colorTakenBy = new Map<PlayerColor, string>();
  for (const p of playersBySeat) {
    colorTakenBy.set(p.color, p.id);
  }

  const occupiedSeatIndices = new Set(playersBySeat.map((p) => p.seatIndex));
  const emptySeatIndices = Array.from({ length: MAX_PLAYERS }, (_, i) => i).filter(
    (idx) => !occupiedSeatIndices.has(idx),
  );

  return (
    <div
      className="wood-panel"
      style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 17, color: 'var(--parchment)' }}>Players</h3>
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Min {minPlayers} to start
          </span>
        </div>
        {isHost && !isSpectator && emptySeatIndices.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              style={{
                padding: '4px 10px',
                fontSize: 13,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
              onClick={() => wsClient.send({ type: 'addBot', botKind: 'smart' })}
              title="Add a fast local heuristic AI bot to an open seat"
            >
              <Bot size={14} aria-hidden="true" />
              <span>+ Add Bot</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={!canAddLlmBot}
              style={{
                padding: '4px 10px',
                fontSize: 13,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                background: canAddLlmBot ? 'rgba(126, 34, 206, 0.45)' : undefined,
                borderColor: canAddLlmBot ? 'rgba(192, 132, 252, 0.55)' : undefined,
                color: canAddLlmBot ? '#f3e8ff' : undefined,
                opacity: canAddLlmBot ? 1 : 0.45,
                cursor: canAddLlmBot ? 'pointer' : 'not-allowed',
              }}
              onClick={() => canAddLlmBot && wsClient.send({ type: 'addBot', botKind: 'llm' })}
              title={
                !llmBotsAvailable
                  ? 'Set GEMINI_API_KEY in server .env to enable Gemini LLM bots'
                  : currentLlmBots >= maxLlmBots
                    ? `Max ${maxLlmBots} Gemini LLM bots per room to protect API quota`
                    : `Add a Gemini reasoning LLM bot (${currentLlmBots}/${maxLlmBots})`
              }
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>+ Gemini Bot</span>
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {playersBySeat.map((player) => {
          const isMe = player.id === selfId;
          const canEditColor = isMe || (isHost && !isSpectator && player.isBot);

          return (
            <div
              key={player.id}
              style={{
                borderRadius: 10,
                padding: '9px 10px',
                background: isMe
                  ? 'rgba(234, 179, 8, 0.08)'
                  : player.isBot && player.botKind === 'llm'
                    ? 'rgba(107, 33, 168, 0.16)'
                    : player.isBot
                      ? 'rgba(14, 116, 144, 0.12)'
                      : 'rgba(0, 0, 0, 0.25)',
                border: `1.5px solid ${
                  isMe
                    ? 'var(--gold)'
                    : player.isBot && player.botKind === 'llm'
                      ? 'rgba(192, 132, 252, 0.42)'
                      : player.isBot
                        ? 'rgba(56, 189, 248, 0.3)'
                        : 'rgba(255,255,255,0.08)'
                }`,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                  <PlayerColorDot color={player.color} size={14} borderWidth={2} />
                  {isMe ? (
                    <input
                      className="input"
                      aria-label="Your player name"
                      style={{ padding: '4px 8px', width: '100%', fontWeight: 700, fontSize: 14 }}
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
                        fontSize: 15,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {player.name}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, flexShrink: 0 }}>
                  {player.isHost && (
                    <span
                      style={{
                        background: '#854d0e',
                        color: '#fef08a',
                        padding: '2px 6px',
                        borderRadius: 5,
                        fontWeight: 700,
                        fontSize: 12,
                      }}
                    >
                      HOST
                    </span>
                  )}
                  {player.isBot && (
                    <span
                      style={{
                        background:
                          player.botKind === 'llm'
                            ? 'rgba(126, 34, 206, 0.5)'
                            : 'rgba(14, 116, 144, 0.45)',
                        color: player.botKind === 'llm' ? '#f3e8ff' : '#bae6fd',
                        border:
                          player.botKind === 'llm'
                            ? '1px solid rgba(192, 132, 252, 0.55)'
                            : '1px solid rgba(56, 189, 248, 0.4)',
                        padding: '2px 6px',
                        borderRadius: 5,
                        fontWeight: 700,
                        fontSize: 11.5,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                      }}
                      title={
                        player.botKind === 'llm'
                          ? 'Gemini Reasoning LLM Bot'
                          : 'Smart Heuristic AI Bot'
                      }
                    >
                      {player.botKind === 'llm' ? (
                        <>
                          <Sparkles size={11} aria-hidden="true" />
                          <span>GEMINI</span>
                        </>
                      ) : (
                        <>
                          <Bot size={11} aria-hidden="true" />
                          <span>BOT</span>
                        </>
                      )}
                    </span>
                  )}
                  {!player.isBot && (
                    <span
                      aria-label={player.connected ? 'Online' : 'Offline'}
                      title={player.connected ? 'Connected' : 'Disconnected'}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: player.connected ? '#22c55e' : '#ef4444',
                          display: 'inline-block',
                        }}
                      />
                      {!player.connected && (
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#fca5a5' }}>
                          Offline
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div
                  role="group"
                  aria-label={`${player.name} color selection`}
                  style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}
                >
                  {PLAYER_COLORS.map((c) => {
                    const holderId = colorTakenBy.get(c);
                    const takenByOther = holderId !== undefined && holderId !== player.id;
                    const selected = player.color === c;
                    const iconColor = c === 'white' ? '#0f172a' : '#ffffff';
                    return (
                      <button
                        key={c}
                        type="button"
                        disabled={!canEditColor || takenByOther}
                        aria-pressed={selected}
                        aria-label={
                          takenByOther
                            ? `${c} color taken`
                            : selected
                              ? `${c} color selected`
                              : `Select ${c} color`
                        }
                        onClick={() =>
                          canEditColor &&
                          !takenByOther &&
                          wsClient.send({
                            type: 'setColor',
                            color: c,
                            ...(player.isBot ? { seatId: player.id } : {}),
                          })
                        }
                        title={takenByOther ? `${c} (taken)` : c}
                        className="lobby-color-dot"
                        style={{
                          background: COLOR_HEX[c].fill,
                          border: selected ? '2px solid #fde047' : '2px solid rgba(255,255,255,0.2)',
                          boxShadow: selected ? '0 0 0 2px #16100b, 0 0 0 4px #fde047' : undefined,
                          opacity: takenByOther ? 0.28 : 1,
                          cursor: canEditColor && !takenByOther ? 'pointer' : 'default',
                          transition: 'opacity 0.14s ease, box-shadow 0.14s ease',
                          color: iconColor,
                        }}
                      >
                        {takenByOther ? (
                          <Lock size={10} strokeWidth={2.5} aria-hidden="true" />
                        ) : selected ? (
                          <Check size={11} strokeWidth={3} aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {isMe ? (
                    <button
                      type="button"
                      className={`btn ${player.ready ? 'btn-success' : ''}`}
                      onClick={() => {
                        if (!player.ready) requestAppFullscreen();
                        wsClient.send({ type: 'ready', ready: !player.ready });
                      }}
                      style={{ padding: '4px 10px', fontSize: 13 }}
                    >
                      {player.ready && <Check size={12} strokeWidth={2.75} aria-hidden="true" />}
                      <span>Ready</span>
                    </button>
                  ) : (
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: player.ready || player.isHost ? '#4ade80' : 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      {player.ready || player.isHost ? (
                        <>
                          <Check size={11} strokeWidth={2.75} aria-hidden="true" />
                          <span>Ready</span>
                        </>
                      ) : (
                        'Not ready'
                      )}
                    </span>
                  )}

                  {player.isBot && isHost && !isSpectator && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{
                        padding: '3px 7px',
                        fontSize: 12.5,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                      }}
                      aria-label={`Remove bot ${player.name}`}
                      onClick={() => wsClient.send({ type: 'removeBot', seatId: player.id })}
                    >
                      <X size={12} aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}

                  {!player.isBot && !player.connected && !isSpectator && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: '3px 7px', fontSize: 13 }}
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
          {emptySeatIndices.map((seatIdx) =>
            isHost && !isSpectator ? (
              <button
                key={`empty-${seatIdx}`}
                type="button"
                onClick={() => wsClient.send({ type: 'addBot' })}
                style={{
                  border: '1px dashed rgba(56, 189, 248, 0.35)',
                  borderRadius: 8,
                  padding: '6px 8px',
                  textAlign: 'center',
                  color: '#bae6fd',
                  background: 'rgba(14, 116, 144, 0.08)',
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                }}
                title={`Fill Seat ${seatIdx + 1} with a smart AI bot`}
              >
                <Plus size={12} aria-hidden="true" />
                <span>Seat {seatIdx + 1} · Add Bot</span>
              </button>
            ) : (
              <div
                key={`empty-${seatIdx}`}
                style={{
                  border: '1px dashed rgba(212, 168, 92, 0.25)',
                  borderRadius: 8,
                  padding: '6px 8px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: 13,
                }}
              >
                Seat {seatIdx + 1} — Open
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
};
