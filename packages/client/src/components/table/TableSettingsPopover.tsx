import React, { useState } from 'react';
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

  return (
    <div
      className="wood-panel"
      style={{
        position: 'absolute',
        top: 44,
        right: 8,
        width: 260,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        zIndex: 90,
        fontSize: 12,
      }}
    >
      <div style={{ fontWeight: 700, color: 'var(--parchment)' }}>Table Settings</div>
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
        Confirm cities & Road Building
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
      <div style={{ fontSize: 10, color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 6 }}>
        Shortcuts: Space (Roll/End), B (Build), T (Trade), D (Dev), Esc (Cancel)
      </div>
      {isHost && (
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 8 }}>
          {!confirmReset ? (
            <button
              className="btn btn-danger"
              style={{ width: '100%', fontSize: 12 }}
              onClick={() => setConfirmReset(true)}
            >
              Reset Game to Lobby
            </button>
          ) : (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn btn-danger"
                style={{ flex: 1, fontSize: 11 }}
                onClick={() => {
                  wsClient.send({ type: 'resetToLobby' });
                  setConfirmReset(false);
                  onClose();
                }}
              >
                Confirm Reset
              </button>
              <button
                className="btn"
                style={{ fontSize: 11 }}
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
