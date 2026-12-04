import React from 'react';
import { isFullscreenSupported, requestAppFullscreen } from '../../utils/fullscreen.js';

interface FullscreenPromptOverlayProps {
  isFullscreen: boolean;
  fsPromptHandled: boolean;
  onDismiss: () => void;
}

export const FullscreenPromptOverlay: React.FC<FullscreenPromptOverlayProps> = ({
  isFullscreen,
  fsPromptHandled,
  onDismiss,
}) => {
  if (!isFullscreenSupported() || isFullscreen) return null;

  if (fsPromptHandled) {
    return (
      <button
        className="btn"
        style={{
          position: 'absolute',
          top: 12,
          right: 12,
          zIndex: 30,
          padding: '5px 10px',
          fontSize: 12,
        }}
        onClick={requestAppFullscreen}
        title="Enter Fullscreen"
      >
        ⛶ Fullscreen
      </button>
    );
  }

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 80,
        background: 'rgba(7, 13, 20, 0.72)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        className="wood-panel"
        style={{
          maxWidth: 380,
          padding: '22px 24px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 12,
          borderColor: 'var(--gold)',
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--parchment)' }}>
          ⛶ Play in Fullscreen
        </div>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
          Fullscreen gives the Catan board, numbers, and ports maximum space.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', marginTop: 4 }}>
          <button
            className="btn btn-primary"
            style={{ padding: '10px 16px', fontSize: 14, width: '100%' }}
            onClick={() => {
              requestAppFullscreen();
              onDismiss();
            }}
          >
            Enter Fullscreen
          </button>
          <button
            className="btn"
            style={{ padding: '6px 12px', fontSize: 12, opacity: 0.8 }}
            onClick={onDismiss}
          >
            Continue Windowed
          </button>
        </div>
      </div>
    </div>
  );
};
