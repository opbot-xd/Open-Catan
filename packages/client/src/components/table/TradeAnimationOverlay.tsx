import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftRight } from 'lucide-react';
import { RESOURCES, type ClientGameState, type Resource, type ResourceCounts } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import type { TradeExchangeAnim, TradeOfferBanner } from '../../store/types.js';
import { COLOR_HEX, RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface TradeAnimationOverlayProps {
  gameState: ClientGameState;
  tradeExchangeAnim: TradeExchangeAnim | null;
  tradeOfferBanner: TradeOfferBanner | null;
}

function expandLimited(bundle: Partial<ResourceCounts>, max = 6): Resource[] {
  const out: Resource[] = [];
  for (const r of RESOURCES) {
    const qty = bundle[r] ?? 0;
    for (let i = 0; i < qty; i++) {
      out.push(r);
      if (out.length >= max) return out;
    }
  }
  return out;
}

function summarizeBundle(bundle: Partial<ResourceCounts>): Array<{ resource: Resource; count: number }> {
  return RESOURCES.filter((r) => (bundle[r] ?? 0) > 0).map((r) => ({
    resource: r,
    count: bundle[r] ?? 0,
  }));
}

const SPARK_ANGLES = Array.from({ length: 14 }, (_, i) => (360 / 14) * i);

export const TradeAnimationOverlay: React.FC<TradeAnimationOverlayProps> = ({
  gameState,
  tradeExchangeAnim,
  tradeOfferBanner,
}) => {
  const fromPlayer = tradeExchangeAnim ? gameState.players[tradeExchangeAnim.fromPlayerId] : null;
  const toPlayer = tradeExchangeAnim ? gameState.players[tradeExchangeAnim.toPlayerId] : null;
  const offerPlayer = tradeOfferBanner ? gameState.players[tradeOfferBanner.fromPlayerId] : null;

  const giveCards = tradeExchangeAnim ? expandLimited(tradeExchangeAnim.give, 6) : [];
  const getCards = tradeExchangeAnim ? expandLimited(tradeExchangeAnim.get, 6) : [];

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 7600,
        overflow: 'hidden',
      }}
    >
      {/* A) Trade Accepted Crossing-Cards Cinematic */}
      <AnimatePresence>
        {tradeExchangeAnim && fromPlayer && toPlayer && (
          <motion.div
            key={tradeExchangeAnim.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Subtle radial spotlight behind exchange */}
            <motion.div
              initial={{ scale: 0.5, opacity: 0, x: '-50%', y: '-50%' }}
              animate={{ scale: 1.15, opacity: 0.85, x: '-50%', y: '-50%' }}
              exit={{ opacity: 0, x: '-50%', y: '-50%' }}
              transition={{ duration: 0.45 }}
              style={{
                position: 'absolute',
                top: '38%',
                left: '50%',
                width: 560,
                height: 260,
                borderRadius: '50%',
                background:
                  'radial-gradient(ellipse at center, rgba(250, 204, 21, 0.22) 0%, rgba(0, 0, 0, 0.42) 55%, transparent 78%)',
              }}
            />

            {/* Left Medallion: Proposer */}
            <motion.div
              initial={{ x: -320, y: '-22vh', opacity: 0, scale: 0.8 }}
              animate={{ x: -210, y: '-12vh', opacity: 1, scale: 1 }}
              exit={{ x: -290, opacity: 0, scale: 0.85 }}
              transition={{ type: 'spring', stiffness: 280, damping: 22 }}
              className="wood-panel"
              style={{
                position: 'absolute',
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                borderColor: COLOR_HEX[fromPlayer.color]?.fill ?? '#eab308',
                boxShadow: `0 10px 30px rgba(0,0,0,0.65), 0 0 22px ${COLOR_HEX[fromPlayer.color]?.fill ?? '#eab308'}66`,
              }}
            >
              <PlayerColorDot color={fromPlayer.color} size={14} />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--parchment)' }}>
                  {fromPlayer.name}
                </div>
                <div style={{ fontSize: 10.5, color: '#fca5a5', fontWeight: 700 }}>Sent Offer</div>
              </div>
            </motion.div>

            {/* Right Medallion: Accepter */}
            <motion.div
              initial={{ x: 320, y: '-22vh', opacity: 0, scale: 0.8 }}
              animate={{ x: 210, y: '-12vh', opacity: 1, scale: 1 }}
              exit={{ x: 290, opacity: 0, scale: 0.85 }}
              transition={{ type: 'spring', stiffness: 280, damping: 22 }}
              className="wood-panel"
              style={{
                position: 'absolute',
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                borderColor: COLOR_HEX[toPlayer.color]?.fill ?? '#22c55e',
                boxShadow: `0 10px 30px rgba(0,0,0,0.65), 0 0 22px ${COLOR_HEX[toPlayer.color]?.fill ?? '#22c55e'}66`,
              }}
            >
              <PlayerColorDot color={toPlayer.color} size={14} />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--parchment)' }}>
                  {toPlayer.name}
                </div>
                <div style={{ fontSize: 10.5, color: '#86efac', fontWeight: 700 }}>Accepted!</div>
              </div>
            </motion.div>

            {/* Crossing Cards: Left -> Right (high curved arc) */}
            <div style={{ position: 'absolute', top: '38%', left: '50%', perspective: 900 }}>
              {giveCards.map((res, idx) => (
                <motion.div
                  key={`give-${idx}-${res}`}
                  initial={{ x: -190, y: 10, rotate: -18, rotateY: 0, scale: 0.8, opacity: 0 }}
                  animate={{
                    x: [-190, 0, 190],
                    y: [10, -88 - (idx % 3) * 14, 10],
                    rotate: [-18, 8, 12],
                    rotateY: [0, 180, 360],
                    scale: [0.8, 1.2, 0.85],
                    opacity: [0, 1, 1, 0],
                  }}
                  transition={{
                    duration: 1.05,
                    delay: idx * 0.07,
                    times: [0, 0.45, 0.9, 1],
                    ease: 'easeInOut',
                  }}
                  style={{
                    position: 'absolute',
                    marginLeft: -27,
                    marginTop: -38,
                    width: 54,
                    height: 76,
                    borderRadius: 7,
                    overflow: 'hidden',
                    border: `2px solid ${RESOURCE_COLOR[res]}`,
                    boxShadow: `0 12px 24px rgba(0,0,0,0.65), 0 0 18px ${RESOURCE_COLOR[res]}99`,
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${res}`)}
                    alt={RESOURCE_LABEL[res]}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </motion.div>
              ))}

              {/* Crossing Cards: Right -> Left (low counter-arc) */}
              {getCards.map((res, idx) => (
                <motion.div
                  key={`get-${idx}-${res}`}
                  initial={{ x: 190, y: -10, rotate: 18, rotateY: 0, scale: 0.8, opacity: 0 }}
                  animate={{
                    x: [190, 0, -190],
                    y: [-10, 82 + (idx % 3) * 14, -10],
                    rotate: [18, -8, -12],
                    rotateY: [0, -180, -360],
                    scale: [0.8, 1.2, 0.85],
                    opacity: [0, 1, 1, 0],
                  }}
                  transition={{
                    duration: 1.05,
                    delay: idx * 0.07,
                    times: [0, 0.45, 0.9, 1],
                    ease: 'easeInOut',
                  }}
                  style={{
                    position: 'absolute',
                    marginLeft: -27,
                    marginTop: -38,
                    width: 54,
                    height: 76,
                    borderRadius: 7,
                    overflow: 'hidden',
                    border: `2px solid ${RESOURCE_COLOR[res]}`,
                    boxShadow: `0 12px 24px rgba(0,0,0,0.65), 0 0 18px ${RESOURCE_COLOR[res]}99`,
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${res}`)}
                    alt={RESOURCE_LABEL[res]}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </motion.div>
              ))}

              {/* Mid-air Golden Deal Clash */}
              <motion.div
                initial={{ scale: 0.2, opacity: 0 }}
                animate={{ scale: [0.2, 2.5], opacity: [0, 0.95, 0] }}
                transition={{ duration: 0.65, delay: 0.45, ease: 'easeOut' }}
                style={{
                  position: 'absolute',
                  width: 90,
                  height: 90,
                  marginLeft: -45,
                  marginTop: -45,
                  borderRadius: '50%',
                  border: '3px solid #fde047',
                  boxShadow: '0 0 32px rgba(250, 204, 21, 0.9)',
                }}
              />
              {SPARK_ANGLES.map((deg) => {
                const rad = (deg * Math.PI) / 180;
                const dist = 105;
                return (
                  <motion.div
                    key={deg}
                    initial={{ x: 0, y: 0, scale: 0, opacity: 0, rotate: 45 }}
                    animate={{
                      x: [0, Math.cos(rad) * dist],
                      y: [0, Math.sin(rad) * dist],
                      scale: [0, 1.15, 0.2],
                      opacity: [0, 1, 0],
                      rotate: 45,
                    }}
                    transition={{ duration: 0.72, delay: 0.45, ease: 'easeOut' }}
                    style={{
                      position: 'absolute',
                      width: 10,
                      height: 10,
                      marginLeft: -5,
                      marginTop: -5,
                      borderRadius: 2,
                      background: '#fde047',
                      boxShadow: '0 0 12px #f59e0b',
                    }}
                  />
                );
              })}

              <motion.div
                initial={{ scale: 0.5, opacity: 0, x: '-50%', y: '-50%' }}
                animate={{ scale: [0.5, 1.12, 1], opacity: [0, 1, 1, 0], x: '-50%', y: '-50%' }}
                transition={{ duration: 1.5, delay: 0.45, times: [0, 0.2, 0.75, 1] }}
                className="wood-panel"
                style={{
                  position: 'absolute',
                  padding: '7px 16px',
                  borderColor: '#fde047',
                  background: 'rgba(20, 14, 8, 0.94)',
                  boxShadow: '0 0 30px rgba(250, 204, 21, 0.65)',
                  whiteSpace: 'nowrap',
                  fontSize: 14,
                  fontWeight: 900,
                  color: '#fde047',
                  letterSpacing: 0.5,
                }}
              >
                🤝 TRADE COMPLETE!
              </motion.div>
            </div>

            {/* Bottom Summary Pill */}
            <motion.div
              initial={{ y: 24, opacity: 0, scale: 0.92 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 16, opacity: 0 }}
              transition={{ delay: 0.22, type: 'spring', stiffness: 320, damping: 24 }}
              className="wood-panel"
              style={{
                position: 'absolute',
                top: '56%',
                padding: '8px 16px',
                borderColor: 'rgba(250, 204, 21, 0.65)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 13,
                fontWeight: 700,
                boxShadow: '0 12px 32px rgba(0,0,0,0.68)',
              }}
            >
              <span style={{ color: 'var(--parchment)' }}>{fromPlayer.name}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {summarizeBundle(tradeExchangeAnim.give).map(({ resource, count }) => (
                  <span
                    key={`sum-g-${resource}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    <img
                      src={assetManager.getUrl(`card_${resource}`)}
                      alt={RESOURCE_LABEL[resource]}
                      style={{ width: 16, height: 22, borderRadius: 3, objectFit: 'cover' }}
                    />
                    <span style={{ color: '#fde047' }}>×{count}</span>
                  </span>
                ))}
              </span>
              <ArrowLeftRight size={15} color="#fde047" />
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {summarizeBundle(tradeExchangeAnim.get).map(({ resource, count }) => (
                  <span
                    key={`sum-t-${resource}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    <img
                      src={assetManager.getUrl(`card_${resource}`)}
                      alt={RESOURCE_LABEL[resource]}
                      style={{ width: 16, height: 22, borderRadius: 3, objectFit: 'cover' }}
                    />
                    <span style={{ color: '#86efac' }}>×{count}</span>
                  </span>
                ))}
              </span>
              <span style={{ color: 'var(--parchment)' }}>{toPlayer.name}</span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* B) Trade Proposed Tabletop Pulse (hidden during accepted cinematic) */}
      <div
        style={{
          position: 'absolute',
          top: 66,
          left: '50%',
          transform: 'translateX(-50%)',
        }}
      >
        <AnimatePresence>
          {!tradeExchangeAnim && tradeOfferBanner && offerPlayer && (
            <motion.div
              key={tradeOfferBanner.id}
              initial={{ y: -24, opacity: 0, scale: 0.9 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: -16, opacity: 0, scale: 0.94 }}
              transition={{ type: 'spring', stiffness: 360, damping: 24 }}
              className="wood-panel"
              style={{
                padding: '7px 14px',
                borderColor: 'rgba(250, 204, 21, 0.65)',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                fontSize: 12.5,
                fontWeight: 700,
                boxShadow: '0 10px 26px rgba(0,0,0,0.55)',
                whiteSpace: 'nowrap',
              }}
            >
            <PlayerColorDot color={offerPlayer.color} size={9} />
            <span style={{ color: 'var(--parchment)' }}>{offerPlayer.name} offers</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {summarizeBundle(tradeOfferBanner.give).map(({ resource, count }) => (
                <span
                  key={`off-g-${resource}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
                >
                  <img
                    src={assetManager.getUrl(`card_${resource}`)}
                    alt={RESOURCE_LABEL[resource]}
                    style={{ width: 14, height: 20, borderRadius: 2, objectFit: 'cover' }}
                  />
                  <span style={{ color: '#fde047' }}>×{count}</span>
                </span>
              ))}
            </span>
            <ArrowLeftRight size={13} color="#fde047" />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {summarizeBundle(tradeOfferBanner.get).map(({ resource, count }) => (
                <span
                  key={`off-t-${resource}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
                >
                  <img
                    src={assetManager.getUrl(`card_${resource}`)}
                    alt={RESOURCE_LABEL[resource]}
                    style={{ width: 14, height: 20, borderRadius: 2, objectFit: 'cover' }}
                  />
                  <span style={{ color: '#86efac' }}>×{count}</span>
                </span>
              ))}
            </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
