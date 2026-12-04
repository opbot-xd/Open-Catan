import React from 'react';
import type { ToastItem } from '../store/types.js';

interface ToastStackProps {
  toasts: ToastItem[];
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts }) => (
  <div
    style={{
      position: 'fixed',
      top: 56,
      right: 16,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      zIndex: 8500,
      pointerEvents: 'none',
    }}
  >
    {toasts.map((t) => (
      <div
        key={t.id}
        className="wood-panel"
        style={{
          padding: '8px 14px',
          fontSize: 13,
          fontWeight: 600,
          borderColor:
            t.tone === 'error'
              ? '#ef4444'
              : t.tone === 'success'
                ? '#22c55e'
                : 'rgba(234, 179, 8, 0.45)',
          color: t.tone === 'error' ? '#fecaca' : 'var(--text-main)',
        }}
      >
        {t.text}
      </div>
    ))}
  </div>
);
