import React from 'react';
import { Check, Maximize2, Minimize2 } from 'lucide-react';
import { MAX_PLAYERS } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { isFullscreenSupported, toggleAppFullscreen } from '../../utils/fullscreen.js';

interface LobbyHeaderProps {
  playerCount: number;
  readyCount: number;
  allReady: boolean;
  isFullscreen: boolean;
}

export const LobbyHeader: React.FC<LobbyHeaderProps> = ({
  playerCount,
  readyCount,
  allReady,
  isFullscreen,
}) => (
  <header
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
      <h2 style={{ margin: 0, fontSize: 20, color: 'var(--parchment)' }}>Game Lobby</h2>
      <span
        style={{
          fontSize: 13,
          fontWeight: 700,
          padding: '3px 9px',
          borderRadius: 5,
          background: 'rgba(0, 0, 0, 0.35)',
          border: '1px solid rgba(212, 168, 92, 0.28)',
          color: 'var(--parchment)',
        }}
      >
        Players {playerCount}/{MAX_PLAYERS}
      </span>
      <span
        style={{
          fontSize: 13,
          fontWeight: 700,
          padding: '3px 9px',
          borderRadius: 5,
          background: allReady ? 'rgba(21, 128, 61, 0.35)' : 'rgba(0, 0, 0, 0.35)',
          border: `1px solid ${allReady ? 'rgba(34, 197, 94, 0.6)' : 'rgba(255, 255, 255, 0.14)'}`,
          color: allReady ? '#86efac' : 'var(--text-muted)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        {allReady && <Check size={11} strokeWidth={2.75} aria-hidden="true" />}
        <span>
          Ready {readyCount}/{playerCount}
        </span>
      </span>
    </div>

    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {isFullscreenSupported() && (
        <button
          type="button"
          className="btn"
          style={{ padding: '6px 10px', fontSize: 14 }}
          onClick={toggleAppFullscreen}
          title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {isFullscreen ? (
            <Minimize2 size={13} aria-hidden="true" />
          ) : (
            <Maximize2 size={13} aria-hidden="true" />
          )}
          <span>{isFullscreen ? 'Exit FS' : 'Fullscreen'}</span>
        </button>
      )}
      <button
        type="button"
        className="btn"
        style={{ padding: '6px 12px', fontSize: 14 }}
        onClick={() => wsClient.forgetRoom()}
        title="Leave room and clear saved token"
      >
        Leave
      </button>
    </div>
  </header>
);
