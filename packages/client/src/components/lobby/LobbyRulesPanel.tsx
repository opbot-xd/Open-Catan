import React from 'react';
import {
  STANDARD_BOARD_MAX_PLAYERS,
  type BoardSize,
  type LobbySettings,
} from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';

interface LobbyRulesPanelProps {
  settings: LobbySettings;
  isHost: boolean;
  playerCount: number;
}

export const LobbyRulesPanel: React.FC<LobbyRulesPanelProps> = ({
  settings,
  isHost,
  playerCount,
}) => {
  const canEnableSbp = playerCount >= 4;
  const sbpChecked = canEnableSbp && settings.sbpEnabled;
  const canUseStandardBoard = playerCount <= STANDARD_BOARD_MAX_PLAYERS;
  const selectedBoardSize: BoardSize = canUseStandardBoard ? settings.boardSize : 'large';

  return (
    <div
      className="wood-panel"
      style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0, fontSize: 17, color: 'var(--parchment)' }}>Game Rules</h3>
        {!isHost && (
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Host controls settings</span>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 }}>
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <span>Board Size</span>
          <select
            className="input"
            aria-label="Board Size"
            style={{ padding: '5px 8px', fontSize: 14, maxWidth: '100%', minWidth: 0 }}
            disabled={!isHost}
            value={selectedBoardSize}
            onChange={(e) =>
              wsClient.send({
                type: 'lobbySettings',
                settings: { boardSize: e.target.value as BoardSize },
              })
            }
          >
            <option value="large">Big Board (30 hexes · 5–8p)</option>
            <option value="standard" disabled={!canUseStandardBoard}>
              4-Player Board (19 hexes · max 4p)
            </option>
          </select>
        </label>
        {!canUseStandardBoard && (
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            4-Player board is only available with 4 or fewer players.
          </span>
        )}
      </div>

      <div className="lobby-rules-grid">
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span>Target VP</span>
          <select
            className="input"
            style={{ padding: '5px 8px', fontSize: 14 }}
            disabled={!isHost}
            value={settings.targetVP}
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
            style={{ padding: '5px 8px', fontSize: 14 }}
            disabled={!isHost}
            value={settings.turnTimerSec}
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

      <label
        className="lobby-toggle-chip"
        title="Show remaining bank resource and development deck counts during the game"
      >
        <input
          type="checkbox"
          disabled={!isHost}
          checked={Boolean(settings.showBankStats)}
          onChange={(e) =>
            wsClient.send({
              type: 'lobbySettings',
              settings: { showBankStats: e.target.checked },
            })
          }
        />
        <span>Show Bank Stats</span>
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
            fontSize: 14,
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span>SBP Window</span>
            <select
              className="input"
              style={{ padding: '4px 8px', fontSize: 14 }}
              disabled={!isHost}
              value={settings.sbpDurationSec}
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
          <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.4 }}>
            Only the player 3 seats clockwise from the dice roller gets an SBP window (Build, Buy &amp; Play Dev Cards, Bank / Harbor Trade — no player trades).
          </div>
        </div>
      )}
    </div>
  );
};
