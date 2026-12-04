import React from 'react';
import { wsClient } from '../../net/wsClient.js';
import type { GameStore } from '../../store/types.js';

interface BoardControlsProps {
  confirmTarget: GameStore['confirmTarget'];
  setConfirmTarget: (target: GameStore['confirmTarget']) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRecenter: () => void;
}

export const BoardControls: React.FC<BoardControlsProps> = ({
  confirmTarget,
  setConfirmTarget,
  onZoomIn,
  onZoomOut,
  onRecenter,
}) => (
  <>
    {/* Zoom / Recenter controls */}
    <div
      style={{
        position: 'absolute',
        top: 10,
        right: 10,
        display: 'flex',
        gap: 4,
      }}
    >
      <button className="btn" onClick={onZoomIn} title="Zoom in">
        +
      </button>
      <button className="btn" onClick={onZoomOut} title="Zoom out">
        −
      </button>
      <button className="btn" onClick={onRecenter} title="Double-click board to recenter">
        Center
      </button>
    </div>

    {/* Brief Confirm mini-popup for City & Road Building */}
    {confirmTarget && (
      <div
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '8px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          zIndex: 30,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 600 }}>
          {confirmTarget.kind === 'city' ? 'Upgrade settlement to City?' : 'Place free road here?'}
        </span>
        <button
          className="btn btn-primary"
          onClick={() => {
            if (confirmTarget.kind === 'city') {
              wsClient.sendAction({ type: 'buildCity', vertexId: confirmTarget.id });
            } else {
              wsClient.sendAction({ type: 'placeFreeRoad', edgeId: confirmTarget.id });
            }
            setConfirmTarget(null);
          }}
        >
          Confirm
        </button>
        <button className="btn" onClick={() => setConfirmTarget(null)}>
          Cancel
        </button>
      </div>
    )}
  </>
);
