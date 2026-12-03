import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { assetManager } from '../../assets/assetManager.js';
import { useGameStore } from '../../store/gameStore.js';

export const FlyingCardsLayer: React.FC = () => {
  const flyingCards = useGameStore((s) => s.flyingCards);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 7000,
      }}
    >
      <AnimatePresence>
        {flyingCards.map((fc, idx) => (
          <motion.img
            key={fc.id}
            src={assetManager.getUrl(`card_${fc.resource}`)}
            alt={fc.resource}
            initial={{
              x: window.innerWidth / 2 - 40,
              y: window.innerHeight / 2 - 40,
              scale: 0.75,
              opacity: 0.95,
              rotate: -10,
            }}
            animate={{
              x: window.innerWidth - 310 + (idx % 5) * 52,
              y: 66,
              scale: 0.95,
              opacity: 0,
              rotate: 0,
            }}
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.6,
              delay: (idx % 4) * 0.06,
              ease: [0.22, 1, 0.36, 1],
            }}
            style={{
              position: 'absolute',
              width: 46,
              height: 64,
              borderRadius: 6,
              boxShadow: '0 8px 20px rgba(0,0,0,0.5)',
            }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
};
