import React, { useEffect } from 'react';
import { Maximize2 } from 'lucide-react';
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
  useEffect(() => {
    if (!isFullscreenSupported() || isFullscreen || fsPromptHandled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, fsPromptHandled, onDismiss]);

  if (!isFullscreenSupported() || isFullscreen) return null;

  if (fsPromptHandled) {
    return (
      <button
        type="button"
        className="btn fullscreen-floating-btn"
        style={{
          position: 'absolute',
          top: 12,
          right: 12,
          zIndex: 30,
          padding: '5px 10px',
          fontSize: 14,
        }}
        onClick={requestAppFullscreen}
        title="Enter Fullscreen"
      >
        <Maximize2 size={13} aria-hidden="true" />
        <span>Fullscreen</span>
      </button>
    );
  }

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 80,
        background: 'rgba(10, 8, 6, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fullscreen-prompt-title"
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
        <div
          id="fullscreen-prompt-title"
          style={{
            fontSize: 20,
            fontWeight: 800,
            color: 'var(--parchment)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Maximize2 size={19} color="var(--gold)" aria-hidden="true" />
          <span>Play in Fullscreen</span>
        </div>
        <div style={{ fontSize: 15, color: 'var(--text-muted)', lineHeight: 1.45 }}>
          Fullscreen gives the Catan board, numbers, and ports maximum space.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '10px 16px', fontSize: 16, width: '100%' }}
            onClick={() => {
              requestAppFullscreen();
              onDismiss();
            }}
          >
            Enter Fullscreen
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: '6px 12px', fontSize: 14 }}
            onClick={onDismiss}
          >
            Continue Windowed
          </button>
        </div>
      </div>
    </div>
  );
};
