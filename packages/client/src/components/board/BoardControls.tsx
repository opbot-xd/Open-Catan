import React from 'react';
import { Crosshair, ZoomIn, ZoomOut } from 'lucide-react';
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
      <button
        type="button"
        className="btn"
        onClick={onZoomIn}
        aria-label="Zoom in"
        title="Zoom in"
        style={{ padding: '7px 10px' }}
      >
        <ZoomIn size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn"
        onClick={onZoomOut}
        aria-label="Zoom out"
        title="Zoom out"
        style={{ padding: '7px 10px' }}
      >
        <ZoomOut size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="btn"
        onClick={onRecenter}
        aria-label="Recenter board"
        title="Double-click board to recenter"
      >
        <Crosshair size={14} aria-hidden="true" />
        <span>Center</span>
      </button>
    </div>

    {/* Brief Confirm mini-popup for City & Road Building */}
    {confirmTarget && (
      <div
        role="dialog"
        aria-label="Confirm placement"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: 'calc(50% + var(--left-hud-inset, 0px) / 2)',
          transform: 'translateX(-50%)',
          padding: '8px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          zIndex: 30,
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          {confirmTarget.kind === 'city' ? 'Upgrade settlement to City?' : 'Place free road here?'}
        </span>
        <button
          type="button"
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
        <button type="button" className="btn" onClick={() => setConfirmTarget(null)}>
          Cancel
        </button>
      </div>
    )}
  </>
);
