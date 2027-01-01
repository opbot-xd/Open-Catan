import React from 'react';
import {
  Dices,
  Eye,
  Layers,
  LogOut,
  Maximize2,
  Minimize2,
  Radio,
  ScrollText,
  Settings,
  Timer,
  X,
} from 'lucide-react';
import { RESOURCES, getActivePlayerId, type ClientGameState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import type { UiSettings } from '../../store/types.js';
import { isFullscreenSupported, toggleAppFullscreen } from '../../utils/fullscreen.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';
import { TableSettingsPopover } from './TableSettingsPopover.js';

const PHASE_LABEL: Record<ClientGameState['phase'], string> = {
  lobby: 'Lobby',
  order_roll: 'Roll for Turn Order',
  setup: 'Setup',
  roll: 'Pre-Roll',
  discard: 'Discarding',
  robber_move: 'Moving the Robber',
  robber_steal: 'Stealing',
  main: 'Build & Trade',
  road_building: 'Road Building',
  sbp: 'Special Building',
  gameover: 'Game Over',
};

interface SpectatorDockProps {
  gameState: ClientGameState;
  spectatorCount: number;
  rttMs: number | null;
  isFullscreen: boolean;
  uiSettings: UiSettings;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
  showSettings: boolean;
  setShowSettings: React.Dispatch<React.SetStateAction<boolean>>;
  isMobile?: boolean;
  mobileOpen?: boolean;
  onCloseMobileSheet?: () => void;
}

const Chip: React.FC<{ icon: React.ReactNode; label: string; value: React.ReactNode }> = ({
  icon,
  label,
  value,
}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: 7,
      padding: '6px 9px',
      borderRadius: 8,
      background: 'rgba(0,0,0,0.24)',
      border: '1px solid rgba(255,255,255,0.08)',
      minWidth: 0,
    }}
  >
    <span style={{ color: 'var(--gold)', display: 'inline-flex', flexShrink: 0 }}>{icon}</span>
    <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.2 }}>
      <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: 'var(--text-muted)' }}>
        {label.toUpperCase()}
      </span>
      <span
        style={{
          fontSize: 14,
          fontWeight: 700,
          color: 'var(--parchment)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {value}
      </span>
    </span>
  </div>
);

export const SpectatorDock: React.FC<SpectatorDockProps> = ({
  gameState,
  spectatorCount,
  rttMs,
  isFullscreen,
  uiSettings,
  updateUiSettings,
  showSettings,
  setShowSettings,
  isMobile = false,
  mobileOpen = false,
  onCloseMobileSheet,
}) => {
  const hiddenOnMobile = isMobile && !mobileOpen;
  const activeId = getActivePlayerId(gameState);
  const activePlayer = activeId ? gameState.players[activeId] : null;
  const activeIndex = activeId ? gameState.turnOrder.indexOf(activeId) : -1;
  const nextId =
    activeIndex >= 0 && gameState.turnOrder.length > 0
      ? gameState.turnOrder[(activeIndex + 1) % gameState.turnOrder.length]
      : null;
  const nextPlayer = nextId ? gameState.players[nextId] : null;

  return (
    <aside
      className={`game-dock wood-panel${hiddenOnMobile ? ' mobile-dock-hidden' : ''}`}
      aria-label="Spectator information"
      style={{ position: 'relative' }}
    >
      <header
        className="dock-desktop-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
          padding: '8px 10px',
          borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
        }}
      >
        <span
          style={{
            fontWeight: 700,
            fontSize: 16,
            color: 'var(--parchment)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Eye size={16} color="var(--gold)" aria-hidden="true" />
          <span>Spectator Mode</span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: 0.6,
              padding: '2px 7px',
              borderRadius: 999,
              background: 'rgba(234, 179, 8, 0.16)',
              border: '1px solid rgba(234, 179, 8, 0.45)',
              color: '#fde047',
            }}
          >
            READ-ONLY
          </span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <span
            title="Connected spectators"
            style={{
              fontSize: 12.5,
              fontWeight: 700,
              color: 'var(--text-muted)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Radio size={13} aria-hidden="true" />
            {spectatorCount} watching
          </span>
          {rttMs !== null && (
            <span style={{ fontSize: 12.5, color: rttMs < 80 ? '#4ade80' : '#facc15' }}>
              {rttMs}ms
            </span>
          )}
          {isFullscreenSupported() && (
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 8px' }}
              onClick={toggleAppFullscreen}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? (
                <Minimize2 size={14} aria-hidden="true" />
              ) : (
                <Maximize2 size={14} aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ padding: '5px 8px' }}
            onClick={() => setShowSettings((s) => !s)}
            aria-label="Table Settings"
            aria-expanded={showSettings}
            title="Table Settings"
          >
            <Settings size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: '5px 8px', fontSize: 12.5 }}
            onClick={() => wsClient.forgetRoom()}
            aria-label="Leave spectator mode"
            title="Leave room and exit spectator mode"
          >
            <LogOut size={13} aria-hidden="true" />
            <span>Leave</span>
          </button>
        </div>
      </header>

      {isMobile && mobileOpen && (
        <div className="mobile-sheet-header">
          <span
            style={{
              fontWeight: 800,
              fontSize: 16,
              color: 'var(--parchment)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Eye size={15} color="var(--gold)" aria-hidden="true" />
            <span>Spectator Info</span>
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 9px', minHeight: 34, fontSize: 12.5 }}
              onClick={() => wsClient.forgetRoom()}
            >
              <LogOut size={13} aria-hidden="true" />
              <span>Leave</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 9px', minHeight: 34 }}
              onClick={onCloseMobileSheet}
              aria-label="Close panel"
            >
              <X size={15} aria-hidden="true" />
              <span>Board</span>
            </button>
          </div>
        </div>
      )}

      {!isMobile && showSettings && (
        <TableSettingsPopover
          self={null}
          isHost={false}
          uiSettings={uiSettings}
          updateUiSettings={updateUiSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      <div
        className="dock-scroll-body"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: 7,
          }}
        >
          <Chip
            icon={<Timer size={14} />}
            label="Phase"
            value={PHASE_LABEL[gameState.phase]}
          />
          <Chip
            icon={<Radio size={14} />}
            label={gameState.phase === 'gameover' ? 'Winner' : 'Current Player'}
            value={
              gameState.phase === 'gameover'
                ? gameState.winnerId
                  ? gameState.players[gameState.winnerId]?.name ?? '—'
                  : '—'
                : activePlayer
                  ? `${activePlayer.name}${activePlayer.connected ? '' : ' (offline)'}`
                  : '—'
            }
          />
          <Chip
            icon={<Radio size={14} />}
            label="Next Up"
            value={nextPlayer ? nextPlayer.name : '—'}
          />
          <Chip
            icon={<Dices size={14} />}
            label="Last Roll"
            value={gameState.lastRoll ? `${gameState.lastRoll.total}` : '—'}
          />
          <Chip
            icon={<ScrollText size={14} />}
            label="Dev Deck"
            value={`${gameState.devDeckCount} left`}
          />
          <Chip
            icon={<Layers size={14} />}
            label="Open Trades"
            value={`${gameState.tradeOffers.length}`}
          />
        </div>

        {gameState.settings.showBankStats && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 7,
              paddingTop: 2,
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: 0.5,
                color: 'var(--text-muted)',
              }}
            >
              BANK
            </span>
            {RESOURCES.map((r) => (
              <span
                key={r}
                title={`${RESOURCE_LABEL[r]} in bank`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(0,0,0,0.26)',
                  border: `1px solid ${RESOURCE_COLOR[r]}66`,
                  fontSize: 13,
                  fontWeight: 700,
                  color: 'var(--parchment)',
                }}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: RESOURCE_COLOR[r],
                    display: 'inline-block',
                  }}
                />
                {gameState.bank[r]}
              </span>
            ))}
          </div>
        )}

        {activePlayer && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13,
              color: 'var(--text-muted)',
            }}
          >
            <PlayerColorDot color={activePlayer.color} size={9} />
            <span>
              Turn {gameState.turnNumber} · {gameState.turnOrder.length} players · spectating live
            </span>
          </div>
        )}
      </div>
    </aside>
  );
};
