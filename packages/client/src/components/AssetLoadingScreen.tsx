import React from 'react';
import type { AssetProgress } from '../assets/assetManager.js';

interface AssetLoadingScreenProps {
  progress: AssetProgress;
}

export const AssetLoadingScreen: React.FC<AssetLoadingScreenProps> = ({ progress }) => {
  const pct = Math.round((progress.loaded / Math.max(1, progress.total)) * 100);
  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
      }}
    >
      <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--parchment)' }}>
        Preparing the Catan Table…
      </div>
      <div
        style={{
          width: 260,
          height: 10,
          borderRadius: 6,
          background: 'rgba(255,255,255,0.1)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: '100%',
            background: 'linear-gradient(90deg, #eab308, #fde047)',
            transition: 'width 0.15s ease',
          }}
        />
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
        {progress.loaded} / {progress.total} assets
      </div>
    </div>
  );
};
