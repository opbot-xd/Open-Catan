import React from 'react';
import { Crosshair, ZoomIn, ZoomOut } from 'lucide-react';
import type { GameStore } from '../../store/types.js';
import { dispatchConfirmTarget, getConfirmPrompt } from './confirmAction.js';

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
    <div className="board-controls-bar">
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
        <span className="center-btn-label">Center</span>
      </button>
    </div>

    {/* Brief Confirm mini-popup for placements */}
    {confirmTarget && (
      <div
        role="dialog"
        aria-label="Confirm placement"
        className="wood-panel board-confirm-popup"
      >
        <span style={{ fontSize: 15, fontWeight: 600 }}>
          {getConfirmPrompt(confirmTarget)}
        </span>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            dispatchConfirmTarget(confirmTarget);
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
