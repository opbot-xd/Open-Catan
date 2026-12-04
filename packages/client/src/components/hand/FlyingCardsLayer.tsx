import React from 'react';
import { assetManager } from '../../assets/assetManager.js';
import { useGameStore } from '../../store/gameStore.js';

export const FlyingCardsLayer: React.FC = () => {
  const flyingCards = useGameStore((s) => s.flyingCards);
  if (flyingCards.length === 0) return null;

  const startX = typeof window !== 'undefined' ? window.innerWidth / 2 - 40 : 400;
  const startY = typeof window !== 'undefined' ? window.innerHeight / 2 - 40 : 300;
  const endBaseX = typeof window !== 'undefined' ? window.innerWidth - 310 : 700;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 7000,
      }}
    >
      {flyingCards.map((fc, idx) => (
        <img
          key={fc.id}
          src={assetManager.getUrl(`card_${fc.resource}`)}
          alt={fc.resource}
          className="flying-card"
          style={
            {
              '--fly-sx': `${startX}px`,
              '--fly-sy': `${startY}px`,
              '--fly-ex': `${endBaseX + (idx % 5) * 52}px`,
              '--fly-ey': '66px',
              animationDelay: `${(idx % 4) * 60}ms`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
