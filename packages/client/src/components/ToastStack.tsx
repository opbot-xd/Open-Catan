import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { ToastItem } from '../store/types.js';

interface ToastStackProps {
  toasts: ToastItem[];
}

const ToneIcon: React.FC<{ tone: ToastItem['tone'] }> = ({ tone }) => {
  switch (tone) {
    case 'error':
      return <AlertCircle size={15} color="#f87171" aria-hidden="true" />;
    case 'success':
      return <CheckCircle2 size={15} color="#4ade80" aria-hidden="true" />;
    case 'warn':
      return <AlertTriangle size={15} color="#fbbf24" aria-hidden="true" />;
    default:
      return <Info size={15} color="#eab308" aria-hidden="true" />;
  }
};

export const ToastStack: React.FC<ToastStackProps> = ({ toasts }) => (
  <div
    role="region"
    aria-label="Notifications"
    aria-live="polite"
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
          fontSize: 15,
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          borderColor:
            t.tone === 'error'
              ? '#ef4444'
              : t.tone === 'success'
                ? '#22c55e'
                : t.tone === 'warn'
                  ? '#f59e0b'
                  : 'rgba(234, 179, 8, 0.45)',
          color: t.tone === 'error' ? '#fecaca' : 'var(--text-main)',
        }}
      >
        <ToneIcon tone={t.tone} />
        <span>{t.text}</span>
      </div>
    ))}
  </div>
);
