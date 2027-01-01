import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Coins, Sparkles, Wheat, X } from 'lucide-react';
import { RESOURCES, type ClientGameState, type Resource } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import {
  DEV_CARD_META,
  getDevCardAssetKey,
  getDevCardLabel,
} from '../../utils/devCards.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { DevCardIcon } from '../common/DevCardIcon.js';

export const DevCardModals: React.FC<{ gameState: ClientGameState }> = ({ gameState }) => {
  const devModal = useGameStore((s) => s.devModal);
  const setDevModal = useGameStore((s) => s.setDevModal);
  const boughtDevReveal = useGameStore((s) => s.boughtDevReveal);
  const clearBoughtDevReveal = useGameStore((s) => s.clearBoughtDevReveal);
  const monopolyBanner = useGameStore((s) => s.monopolyBanner);
  const clearMonopolyBanner = useGameStore((s) => s.clearMonopolyBanner);
  const prefersReducedMotion = useReducedMotion();

  const [yop1, setYop1] = useState<Resource>('lumber');
  const [yop2, setYop2] = useState<Resource>('ore');

  useEffect(() => {
    if (devModal !== 'yearOfPlenty') return;
    const firstAvail = RESOURCES.find((r) => gameState.bank[r] > 0) ?? 'lumber';
    setYop1((cur) => (gameState.bank[cur] > 0 ? cur : firstAvail));
    setYop2((cur) => {
      if (cur !== firstAvail && gameState.bank[cur] > 0) return cur;
      if (gameState.bank[firstAvail] > 1) return firstAvail;
      return RESOURCES.find((r) => r !== firstAvail && gameState.bank[r] > 0) ?? firstAvail;
    });
  }, [devModal, gameState.bank]);

  useEffect(() => {
    if (!boughtDevReveal) return;
    const t = setTimeout(() => clearBoughtDevReveal(), 3500);
    return () => clearTimeout(t);
  }, [boughtDevReveal, clearBoughtDevReveal]);

  useEffect(() => {
    if (!monopolyBanner) return;
    const t = setTimeout(() => clearMonopolyBanner(), 3200);
    return () => clearTimeout(t);
  }, [monopolyBanner, clearMonopolyBanner]);

  const yopValid =
    yop1 === yop2 ? gameState.bank[yop1] >= 2 : gameState.bank[yop1] >= 1 && gameState.bank[yop2] >= 1;

  return (
    <>
      {/* Year of Plenty Picker */}
      {devModal === 'yearOfPlenty' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setDevModal('none');
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 8100,
            padding: 12,
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="yop-modal-title"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="wood-panel"
            style={{ width: 'min(430px, 95vw)', maxHeight: '92dvh', overflowY: 'auto', padding: 18, borderColor: '#4ade80' }}
          >
            <h3
              id="yop-modal-title"
              style={{
                margin: '0 0 6px',
                color: 'var(--parchment)',
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Wheat size={18} color="#4ade80" aria-hidden="true" />
              <span>Year of Plenty</span>
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 14.5, color: 'var(--text-muted)' }}>
              Pick any 2 resources from the bank.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {(
                [
                  { label: '1st Resource', selected: yop1, setter: setYop1, other: yop2 },
                  { label: '2nd Resource', selected: yop2, setter: setYop2, other: yop1 },
                ] as const
              ).map((slot, idx) => (
                <div key={slot.label} role="group" aria-label={slot.label}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 800,
                      color: '#86efac',
                      marginBottom: 6,
                      letterSpacing: 0.4,
                    }}
                  >
                    {slot.label.toUpperCase()}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 7 }}>
                    {RESOURCES.map((r) => {
                      const bankQty = gameState.bank[r];
                      const usedByOther = idx === 1 && slot.other === r ? 1 : 0;
                      const available = bankQty - usedByOther > 0;
                      const isSelected = slot.selected === r;
                      return (
                        <motion.button
                          key={r}
                          type="button"
                          disabled={!available}
                          aria-pressed={isSelected}
                          aria-label={
                            gameState.settings.showBankStats
                              ? `${slot.label}: ${RESOURCE_LABEL[r]} (${bankQty} in bank)`
                              : `${slot.label}: ${RESOURCE_LABEL[r]}${available ? '' : ' (empty)'}`
                          }
                          onClick={() => available && slot.setter(r)}
                          whileHover={available ? { y: -3 } : undefined}
                          transition={{ duration: 0.14, ease: 'easeOut' }}
                          style={{
                            position: 'relative',
                            padding: 0,
                            borderRadius: 8,
                            overflow: 'hidden',
                            background: '#1a120b',
                            border: isSelected
                              ? '2px solid #fde047'
                              : '1.5px solid rgba(255,255,255,0.16)',
                            boxShadow: isSelected
                              ? '0 0 0 1px rgba(250, 204, 21, 0.5), 0 6px 14px rgba(0,0,0,0.6)'
                              : '0 4px 10px rgba(0,0,0,0.45)',
                            cursor: available ? 'pointer' : 'not-allowed',
                            opacity: available ? 1 : 0.35,
                            aspectRatio: '54 / 76',
                          }}
                        >
                          <img
                            src={assetManager.getUrl(`card_${r}`)}
                            alt={RESOURCE_LABEL[r]}
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                          />
                          {gameState.settings.showBankStats && (
                            <span
                              style={{
                                position: 'absolute',
                                top: 3,
                                right: 3,
                                padding: '0 5px',
                                borderRadius: 999,
                                background: 'rgba(12,9,7,0.88)',
                                color: '#e2e8f0',
                                fontSize: 11.5,
                                fontWeight: 800,
                              }}
                            >
                              {bankQty}
                            </span>
                          )}
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              right: 0,
                              bottom: 0,
                              padding: '8px 2px 3px',
                              background:
                                'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.92) 55%)',
                              fontSize: 12.5,
                              fontWeight: 800,
                              color: isSelected ? '#fde047' : '#f8fafc',
                              textAlign: 'center',
                            }}
                          >
                            {RESOURCE_LABEL[r]}
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={!yopValid}
                  onClick={() => {
                    if (!yopValid) return;
                    wsClient.sendAction({ type: 'playYearOfPlenty', resources: [yop1, yop2] });
                    setDevModal('none');
                  }}
                >
                  Take {RESOURCE_LABEL[yop1]} &amp; {RESOURCE_LABEL[yop2]}
                </button>
                <button type="button" className="btn" onClick={() => setDevModal('none')}>
                  Cancel
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Monopoly Picker */}
      {devModal === 'monopoly' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setDevModal('none');
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 8100,
            padding: 12,
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="monopoly-modal-title"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="wood-panel"
            style={{ width: 'min(430px, 95vw)', maxHeight: '92dvh', overflowY: 'auto', padding: 18, borderColor: '#d97706' }}
          >
            <h3
              id="monopoly-modal-title"
              style={{
                margin: '0 0 6px',
                color: 'var(--parchment)',
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Coins size={18} color="#d97706" aria-hidden="true" />
              <span>Monopoly</span>
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: 14.5, color: 'var(--text-muted)' }}>
              Claim all cards of one resource from every opponent!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
              {RESOURCES.map((r) => (
                <motion.button
                  key={r}
                  type="button"
                  whileHover={{ y: -3 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  aria-label={`Monopolize ${RESOURCE_LABEL[r]}`}
                  onClick={() => {
                    wsClient.sendAction({ type: 'playMonopoly', resource: r });
                    setDevModal('none');
                  }}
                  style={{
                    position: 'relative',
                    padding: 0,
                    borderRadius: 8,
                    overflow: 'hidden',
                    background: '#1a120b',
                    border: `1.5px solid ${RESOURCE_COLOR[r]}`,
                    boxShadow: '0 6px 14px rgba(0,0,0,0.55)',
                    cursor: 'pointer',
                    aspectRatio: '54 / 76',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${r}`)}
                    alt={RESOURCE_LABEL[r]}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: 0,
                      padding: '10px 2px 4px',
                      background:
                        'linear-gradient(180deg, transparent 0%, rgba(12,9,7,0.95) 55%)',
                      fontSize: 12.5,
                      fontWeight: 800,
                      color: '#f5e9d0',
                      textAlign: 'center',
                    }}
                  >
                    {RESOURCE_LABEL[r]}
                  </div>
                </motion.button>
              ))}
            </div>
            <button
              type="button"
              className="btn"
              style={{ width: '100%', marginTop: 14 }}
              onClick={() => setDevModal('none')}
            >
              Cancel
            </button>
          </motion.div>
        </div>
      )}

      {/* Private Dev Card 3D Flip Reveal */}
      <div
        style={{
          position: 'fixed',
          bottom: 'max(76px, calc(env(safe-area-inset-bottom, 0px) + 68px))',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 7500,
          pointerEvents: boughtDevReveal ? 'auto' : 'none',
        }}
      >
        <AnimatePresence>
          {boughtDevReveal && (
            <motion.div
              key={boughtDevReveal.id}
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="wood-panel"
              style={{
                position: 'relative',
                padding: '14px 18px',
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                borderColor: DEV_CARD_META[boughtDevReveal.type].accent,
                boxShadow: '0 18px 42px rgba(0,0,0,0.75)',
                width: 'min(420px, 92vw)',
              }}
            >
              <button
                type="button"
                onClick={clearBoughtDevReveal}
                aria-label="Dismiss drawn development card"
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: 4,
                  borderRadius: 4,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={15} aria-hidden="true" />
              </button>

              <div style={{ perspective: 1000, width: 108, height: 152, flexShrink: 0 }}>
                <motion.div
                  initial={prefersReducedMotion ? { rotateY: 0 } : { rotateY: 180 }}
                  animate={{ rotateY: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : 0.4, ease: [0.22, 1, 0.36, 1] }}
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: '100%',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  {/* Front Face */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backfaceVisibility: 'hidden',
                      borderRadius: 10,
                      overflow: 'hidden',
                      border: `2px solid ${DEV_CARD_META[boughtDevReveal.type].accent}`,
                      boxShadow: '0 6px 18px rgba(0,0,0,0.6)',
                    }}
                  >
                    <img
                      src={assetManager.getUrl(getDevCardAssetKey(boughtDevReveal))}
                      alt={getDevCardLabel(boughtDevReveal)}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </div>
                  {/* Back Face */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)',
                      borderRadius: 10,
                      overflow: 'hidden',
                      border: '2px solid rgba(212, 168, 92, 0.7)',
                    }}
                  >
                    <img
                      src={assetManager.getUrl('dev_back')}
                      alt="Development Card Back"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </div>
                </motion.div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, paddingRight: 14 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 800,
                    letterSpacing: 0.6,
                    color: 'var(--gold-bright)',
                    textTransform: 'uppercase',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Sparkles size={12} aria-hidden="true" />
                  <span>Development Card Drawn</span>
                </div>
                <div
                  style={{
                    fontSize: 19,
                    fontWeight: 800,
                    color: 'var(--parchment)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <DevCardIcon
                    type={boughtDevReveal.type}
                    size={17}
                    color={DEV_CARD_META[boughtDevReveal.type].accent}
                  />
                  <span>{getDevCardLabel(boughtDevReveal)}</span>
                </div>
                <div
                  style={{
                    marginTop: 2,
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: boughtDevReveal.type === 'vp' ? '#fde047' : '#fca5a5',
                  }}
                >
                  {boughtDevReveal.type === 'vp'
                    ? 'Automatically counts as +1 VP'
                    : 'Playable starting next turn'}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Monopoly Celebration Banner */}
      {monopolyBanner && (
        <div
          role="status"
          aria-live="polite"
          className="wood-panel"
          style={{
            position: 'fixed',
            top: 'max(76px, calc(env(safe-area-inset-top, 0px) + 64px))',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '10px 18px',
            maxWidth: 'calc(100vw - 24px)',
            textAlign: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            zIndex: 7500,
            borderColor: '#d97706',
            fontSize: 16,
            fontWeight: 800,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Coins size={16} color="#d97706" aria-hidden="true" />
          <span>
            {gameState.players[monopolyBanner.playerId]?.name ?? 'Player'} monopolized{' '}
            <span style={{ textTransform: 'uppercase', color: '#fde047' }}>
              {RESOURCE_LABEL[monopolyBanner.resource]}
            </span>{' '}
            and took {monopolyBanner.totalTaken} cards!
          </span>
        </div>
      )}
    </>
  );
};
