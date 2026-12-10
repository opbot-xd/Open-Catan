import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { PlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import type { UiSettings } from '../../store/types.js';

interface TableSettingsPopoverProps {
  self: PlayerState | null;
  isHost: boolean;
  uiSettings: UiSettings;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
  onClose: () => void;
}

export const TableSettingsPopover: React.FC<TableSettingsPopoverProps> = ({
  self,
  isHost,
  uiSettings,
  updateUiSettings,
  onClose,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label="Table settings"
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 44,
        right: 8,
        width: 290,
        padding: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        zIndex: 90,
        fontSize: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontWeight: 700, color: 'var(--parchment)' }}>Table Settings</div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close table settings"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            cursor: 'pointer',
            padding: 3,
            borderRadius: 4,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      {self && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            type="checkbox"
            checked={self.autoCollect}
            onChange={(e) => wsClient.send({ type: 'setAutoCollect', autoCollect: e.target.checked })}
          />
          Auto-collect dice resources
        </label>
      )}
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={uiSettings.confirmCitiesAndRoads}
          onChange={(e) => updateUiSettings({ confirmCitiesAndRoads: e.target.checked })}
        />
        Confirm placements (settlements, cities, robber, Road Building)
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={uiSettings.holdToShakeDice}
          onChange={(e) => updateUiSettings({ holdToShakeDice: e.target.checked })}
        />
        Hold button to shake dice
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={uiSettings.colorblindMode}
          onChange={(e) => updateUiSettings({ colorblindMode: e.target.checked })}
        />
        Colorblind piece symbols
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={uiSettings.highContrast}
          onChange={(e) => updateUiSettings({ highContrast: e.target.checked })}
        />
        High contrast UI
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="checkbox"
          checked={uiSettings.soundMuted}
          onChange={(e) => updateUiSettings({ soundMuted: e.target.checked })}
        />
        Mute sound effects
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span>SFX Vol</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={uiSettings.soundVolume}
          onChange={(e) => updateUiSettings({ soundVolume: Number(e.target.value) })}
          style={{ flex: 1 }}
        />
      </label>
      <div style={{ fontSize: 12.5, color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 6 }}>
        Shortcuts: Space (Roll/End), B (Build), T (Trade), D (Dev), Esc (Cancel)
      </div>
      {isHost && (
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 8 }}>
          {!confirmReset ? (
            <button
              type="button"
              className="btn btn-danger"
              style={{ width: '100%', fontSize: 14 }}
              onClick={() => setConfirmReset(true)}
            >
              Reset Game to Lobby
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-danger"
                style={{ flex: 1, fontSize: 13 }}
                onClick={() => {
                  wsClient.send({ type: 'resetToLobby' });
                  setConfirmReset(false);
                  onClose();
                }}
              >
                Confirm Reset
              </button>
              <button
                type="button"
                className="btn"
                style={{ fontSize: 13 }}
                onClick={() => setConfirmReset(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
