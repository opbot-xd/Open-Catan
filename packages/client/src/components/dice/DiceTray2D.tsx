import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Dices, Swords } from 'lucide-react';
import { createRng, type DiceRollInfo } from '@catan/shared';
import { useGameStore } from '../../store/gameStore.js';
import { wsClient } from '../../net/wsClient.js';
import { emitDiceSound } from './diceSoundBus.js';

interface DiceTray2DProps {
  canRoll: boolean;
  canPlayKnightPreRoll: boolean;
  hasPendingClaims: boolean;
}

type DieTheme = 'ivory' | 'crimson';

const PIP_COORDS: Record<number, Array<[number, number]>> = {
  1: [[31, 31]],
  2: [
    [18, 18],
    [44, 44],
  ],
  3: [
    [18, 18],
    [31, 31],
    [44, 44],
  ],
  4: [
    [18, 18],
    [44, 18],
    [18, 44],
    [44, 44],
  ],
  5: [
    [18, 18],
    [44, 18],
    [31, 31],
    [18, 44],
    [44, 44],
  ],
  6: [
    [18, 16],
    [44, 16],
    [18, 31],
    [44, 31],
    [18, 46],
    [44, 46],
  ],
};

const DieFace2D: React.FC<{ value: number; theme: DieTheme }> = ({ value, theme }) => {
  const uid = useId();
  const gradId = `die-grad-${theme}-${uid}`;
  const pips = PIP_COORDS[value] ?? PIP_COORDS[1];
  const isIvory = theme === 'ivory';

  return (
    <svg
      width="62"
      height="62"
      viewBox="0 0 62 62"
      aria-hidden="true"
      style={{ display: 'block', filter: 'drop-shadow(0 5px 8px rgba(0, 0, 0, 0.55))' }}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          {isIvory ? (
            <>
              <stop offset="0%" stopColor="#fdf8ed" />
              <stop offset="65%" stopColor="#efe2c4" />
              <stop offset="100%" stopColor="#d4be96" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#dc2626" />
              <stop offset="65%" stopColor="#991b1b" />
              <stop offset="100%" stopColor="#5c0f0f" />
            </>
          )}
        </linearGradient>
      </defs>

      {/* Outer beveled die body */}
      <rect
        x="2"
        y="2"
        width="58"
        height="58"
        rx="12"
        fill={`url(#${gradId})`}
        stroke={isIvory ? '#a58b60' : '#450a0a'}
        strokeWidth="2"
      />
      {/* Top-left inner specular rim */}
      <rect
        x="4.5"
        y="4.5"
        width="53"
        height="53"
        rx="10"
        fill="none"
        stroke={isIvory ? 'rgba(255,255,255,0.65)' : 'rgba(254, 243, 199, 0.25)'}
        strokeWidth="1.2"
      />

      {/* Pips with carved shadow + lower rim */}
      {pips.map(([cx, cy], idx) => {
        const r = value === 1 ? 6.8 : 5.2;
        const fill = isIvory ? (value === 1 ? '#b91c1c' : '#1c130b') : '#fef3c7';
        return (
          <g key={idx}>
            <circle
              cx={cx}
              cy={cy - 0.7}
              r={r + 0.5}
              fill={isIvory ? 'rgba(0,0,0,0.22)' : 'rgba(24,4,4,0.55)'}
            />
            <circle
              cx={cx}
              cy={cy + 0.8}
              r={r + 0.3}
              fill={isIvory ? 'rgba(255,255,255,0.55)' : 'rgba(254,243,199,0.2)'}
            />
            <circle cx={cx} cy={cy} r={r} fill={fill} />
            {isIvory && value === 1 && (
              <circle
                cx={cx}
                cy={cy}
                r={r + 0.6}
                fill="none"
                stroke="#d4a85c"
                strokeWidth="1.2"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
};

interface ThrowOffsets {
  x1: number;
  y1: number;
  r1: number;
  x2: number;
  y2: number;
  r2: number;
}

const DEFAULT_OFFSETS: ThrowOffsets = {
  x1: -4,
  y1: 2,
  r1: -4,
  x2: 4,
  y2: -2,
  r2: 5,
};

export const DiceTray2D: React.FC<DiceTray2DProps> = React.memo(({
  canRoll,
  canPlayKnightPreRoll,
}) => {
  const activeDiceAnim = useGameStore((s) => s.activeDiceAnim);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const markDiceSettled = useGameStore((s) => s.markDiceSettled);
  const uiSettings = useGameStore((s) => s.uiSettings);
  const prefersReducedMotion = useReducedMotion();

  const lastRollIdRef = useRef<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [flashTone, setFlashTone] = useState<'none' | 'red' | 'seven'>('none');
  const [displayFaces, setDisplayFaces] = useState<[number, number]>([3, 4]);
  const [offsets, setOffsets] = useState<ThrowOffsets>(DEFAULT_OFFSETS);
  const [rippleKey, setRippleKey] = useState(0);
  const [throwKey, setThrowKey] = useState(0);

  useEffect(() => {
    if (!activeDiceAnim) return;
    if (lastRollIdRef.current === activeDiceAnim.rollId) return;
    lastRollIdRef.current = activeDiceAnim.rollId;

    const roll: DiceRollInfo = activeDiceAnim;
    const rng = createRng(roll.seed);
    const nextOffsets: ThrowOffsets = {
      x1: Math.round((rng() - 0.5) * 14),
      y1: Math.round((rng() - 0.5) * 12),
      r1: Math.round((rng() - 0.5) * 20),
      x2: Math.round((rng() - 0.5) * 14),
      y2: Math.round((rng() - 0.5) * 12),
      r2: Math.round((rng() - 0.5) * 20),
    };
    setOffsets(nextOffsets);

    if (prefersReducedMotion) {
      setDisplayFaces([roll.d1, roll.d2]);
      markDiceSettled();
      return;
    }

    setThrowKey((k) => k + 1);
    emitDiceSound('throw');

    const timers: number[] = [];
    const cycleTimes = [70, 145, 230, 325, 430, 520];
    cycleTimes.forEach((ms, idx) => {
      const f1 = Math.floor(rng() * 6) + 1;
      const f2 = Math.floor(rng() * 6) + 1;
      timers.push(
        window.setTimeout(() => {
          setDisplayFaces([f1, f2]);
          if (idx === 2 || idx === 4) {
            emitDiceSound('bounce');
            setRippleKey((k) => k + 1);
          }
        }, ms),
      );
    });

    timers.push(
      window.setTimeout(() => {
        setDisplayFaces([roll.d1, roll.d2]);
        setRippleKey((k) => k + 1);
        markDiceSettled();
        emitDiceSound('settle');
        if (roll.total === 7) {
          emitDiceSound('seven');
          setFlashTone('seven');
          timers.push(window.setTimeout(() => setFlashTone('none'), 1100));
        } else if (roll.total === 6 || roll.total === 8) {
          emitDiceSound('red');
          setFlashTone('red');
          timers.push(window.setTimeout(() => setFlashTone('none'), 850));
        }
      }, 610),
    );

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [activeDiceAnim, markDiceSettled, prefersReducedMotion]);

  const triggerRoll = () => {
    setHolding(false);
    if (canRoll) {
      wsClient.sendAction({ type: 'rollDice' });
    }
  };

  const calloutTag =
    activeDiceAnim && diceVisualSettled
      ? activeDiceAnim.total === 7
        ? { label: 'ROBBER', bg: '#7f1d1d', border: '#ef4444', fg: '#fecaca' }
        : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
          ? { label: 'HOT', bg: '#9a3412', border: '#f59e0b', fg: '#fef08a' }
          : activeDiceAnim.d1 === activeDiceAnim.d2
            ? { label: 'DOUBLES', bg: 'rgba(21, 128, 61, 0.45)', border: '#22c55e', fg: '#bbf7d0' }
            : null
      : null;

  return (
    <section
      aria-label="Dice tray"
      style={{
        position: 'relative',
        width: '100%',
        flexShrink: 0,
        padding: '10px 11px',
        background: 'rgba(14, 10, 7, 0.45)',
      }}
    >
      <motion.div
        animate={
          !prefersReducedMotion && flashTone === 'seven'
            ? { x: [0, -5, 5, -3, 3, 0] }
            : { x: 0 }
        }
        transition={{ duration: 0.35 }}
        className="felt-panel"
        style={{
          position: 'relative',
          width: '100%',
          padding: 9,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          borderColor:
            flashTone === 'seven'
              ? '#ef4444'
              : flashTone === 'red'
                ? '#f59e0b'
                : undefined,
          boxShadow:
            flashTone === 'seven'
              ? '0 0 22px rgba(239, 68, 68, 0.65)'
              : flashTone === 'red'
                ? '0 0 18px rgba(245, 158, 11, 0.5)'
                : undefined,
        }}
      >
        {/* Stitched 2D Felt Arena */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: 122,
            borderRadius: 9,
            background:
              'radial-gradient(ellipse at 50% 42%, rgba(36, 94, 66, 0.92) 0%, rgba(16, 46, 32, 0.98) 100%)',
            border: '1px dashed rgba(212, 168, 92, 0.35)',
            boxShadow: 'inset 0 4px 14px rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 24,
            overflow: 'hidden',
          }}
        >
          {/* Expanding Impact Ripple Rings on Bounce/Settle */}
          {!prefersReducedMotion && rippleKey > 0 && (
            <motion.div
              key={`ripple-${rippleKey}`}
              initial={{ scale: 0.45, opacity: 0.6 }}
              animate={{ scale: 1.7, opacity: 0 }}
              transition={{ duration: 0.36, ease: 'easeOut' }}
              style={{
                position: 'absolute',
                width: 120,
                height: 68,
                borderRadius: '50%',
                border: `1.5px solid ${flashTone === 'seven' ? '#fca5a5' : 'rgba(253, 224, 71, 0.65)'}`,
                pointerEvents: 'none',
              }}
            />
          )}

          {/* Ivory Die */}
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <motion.div
              key={`d1-${throwKey}`}
              initial={
                prefersReducedMotion || throwKey === 0
                  ? false
                  : { x: -64, y: -38, rotate: -195, scaleX: 1, scaleY: 1, opacity: 0.4 }
              }
              animate={
                holding && !prefersReducedMotion
                  ? {
                      x: [0, -6, 6, -4, 4, 0],
                      y: [-4, -10, -2, -9, -4],
                      rotate: [-10, 12, -14, 10, -6],
                    }
                  : {
                      x: [null, offsets.x1 * 0.35, offsets.x1 * 0.8, offsets.x1],
                      y: [null, 4, -18, 2, offsets.y1],
                      rotate: [null, -42, offsets.r1 + 14, offsets.r1],
                      scaleX: [1, 1.15, 0.94, 1.06, 1],
                      scaleY: [1, 0.85, 1.06, 0.94, 1],
                      opacity: 1,
                    }
              }
              transition={
                holding && !prefersReducedMotion
                  ? { duration: 0.32, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: prefersReducedMotion ? 0.01 : 0.6, ease: [0.22, 1, 0.36, 1] }
              }
            >
              <DieFace2D value={displayFaces[0]} theme="ivory" />
            </motion.div>
            <div
              style={{
                width: 48,
                height: 7,
                marginTop: 4,
                borderRadius: '50%',
                background: 'rgba(0, 0, 0, 0.42)',
                filter: 'blur(2px)',
              }}
            />
          </div>

          {/* Crimson Die */}
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <motion.div
              key={`d2-${throwKey}`}
              initial={
                prefersReducedMotion || throwKey === 0
                  ? false
                  : { x: 64, y: -42, rotate: 210, scaleX: 1, scaleY: 1, opacity: 0.4 }
              }
              animate={
                holding && !prefersReducedMotion
                  ? {
                      x: [0, 6, -6, 4, -4, 0],
                      y: [-3, -11, -3, -8, -3],
                      rotate: [10, -14, 12, -10, 6],
                    }
                  : {
                      x: [null, offsets.x2 * 0.35, offsets.x2 * 0.8, offsets.x2],
                      y: [null, 4, -20, 2, offsets.y2],
                      rotate: [null, 46, offsets.r2 - 14, offsets.r2],
                      scaleX: [1, 1.15, 0.94, 1.06, 1],
                      scaleY: [1, 0.85, 1.06, 0.94, 1],
                      opacity: 1,
                    }
              }
              transition={
                holding && !prefersReducedMotion
                  ? { duration: 0.3, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: prefersReducedMotion ? 0.01 : 0.62, ease: [0.22, 1, 0.36, 1] }
              }
            >
              <DieFace2D value={displayFaces[1]} theme="crimson" />
            </motion.div>
            <div
              style={{
                width: 48,
                height: 7,
                marginTop: 4,
                borderRadius: '50%',
                background: 'rgba(0, 0, 0, 0.42)',
                filter: 'blur(2px)',
              }}
            />
          </div>
        </div>

        {/* Settled Roll Result Callout */}
        <AnimatePresence>
          {activeDiceAnim && diceVisualSettled && (
            <motion.div
              key={activeDiceAnim.rollId}
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              style={{
                position: 'absolute',
                top: 12,
                right: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              {calloutTag && (
                <span
                  style={{
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: calloutTag.bg,
                    border: `1px solid ${calloutTag.border}`,
                    color: calloutTag.fg,
                    fontSize: 10,
                    fontWeight: 900,
                    letterSpacing: 0.4,
                  }}
                >
                  {calloutTag.label}
                </span>
              )}
              <div
                style={{
                  padding: '2px 8px',
                  borderRadius: 6,
                  background:
                    activeDiceAnim.total === 7
                      ? '#991b1b'
                      : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
                        ? '#9a3412'
                        : 'rgba(12, 9, 7, 0.9)',
                  border: '1px solid rgba(253, 224, 71, 0.65)',
                  fontSize: 12.5,
                  fontWeight: 800,
                  color: '#fef08a',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <span style={{ color: '#f5e9d0' }}>{activeDiceAnim.d1}</span>
                <span style={{ color: 'var(--text-muted)' }}>+</span>
                <span style={{ color: '#fca5a5' }}>{activeDiceAnim.d2}</span>
                <span style={{ color: 'var(--text-muted)' }}>=</span>
                <strong style={{ color: '#fde047', fontSize: 13.5 }}>{activeDiceAnim.total}</strong>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: 6, width: '100%' }}>
          <button
            type="button"
            className={`btn ${canRoll ? 'btn-primary' : ''}`}
            disabled={!canRoll}
            style={{
              flex: 1,
              fontSize: 13,
              padding: '8px 12px',
              boxShadow: canRoll
                ? '0 0 0 1px rgba(253, 224, 71, 0.7), 0 4px 12px rgba(0,0,0,0.45)'
                : undefined,
            }}
            onMouseDown={() => {
              if (canRoll && uiSettings.holdToShakeDice) setHolding(true);
            }}
            onMouseUp={() => {
              if (holding) triggerRoll();
            }}
            onMouseLeave={() => {
              if (holding) setHolding(false);
            }}
            onClick={() => {
              if (!uiSettings.holdToShakeDice) triggerRoll();
            }}
            title="Shortcut: Space"
          >
            <Dices size={15} aria-hidden="true" />
            <span>{canRoll ? (holding ? 'Release to Throw!' : 'Roll Dice') : 'Dice Tray'}</span>
          </button>

          {canPlayKnightPreRoll && (
            <button
              type="button"
              className="btn"
              style={{ fontSize: 12, padding: '6px 10px', borderColor: '#f87171' }}
              onClick={() => wsClient.sendAction({ type: 'playKnight' })}
              title="Play a Knight before rolling"
            >
              <Swords size={13} color="#fca5a5" aria-hidden="true" />
              <span>Knight</span>
            </button>
          )}
        </div>
      </motion.div>
    </section>
  );
});
