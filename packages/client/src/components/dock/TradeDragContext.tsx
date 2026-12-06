import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import { Ban, Plus, X } from 'lucide-react';
import type { Resource } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

export type TradeDragSource = 'hand' | 'palette' | 'give' | 'get';
export type TradeDropZoneId = 'give' | 'get';

export interface ActiveTradeDrag {
  resource: Resource;
  source: TradeDragSource;
  canDropGive: boolean;
  canDropGet: boolean;
}

export interface TradeDropPayload {
  resource: Resource;
  source: TradeDragSource;
  target: TradeDropZoneId | 'outside';
}

interface ImpactBurst {
  id: string;
  x: number;
  y: number;
  resource: Resource;
  kind: 'snap' | 'remove';
}

interface TradeDragContextValue {
  activeDrag: ActiveTradeDrag | null;
  isDragging: boolean;
  hoveredZone: TradeDropZoneId | null;
  justDraggedRef: React.MutableRefObject<boolean>;
  startDrag: (e: React.PointerEvent, drag: ActiveTradeDrag) => void;
  registerDropZone: (zone: TradeDropZoneId, el: HTMLElement | null) => void;
  registerDropHandler: (handler: ((payload: TradeDropPayload) => void) | null) => void;
}

const TradeDragContext = createContext<TradeDragContextValue | null>(null);

const NOOP_DRAG_CTX: TradeDragContextValue = {
  activeDrag: null,
  isDragging: false,
  hoveredZone: null,
  justDraggedRef: { current: false },
  startDrag: () => {},
  registerDropZone: () => {},
  registerDropHandler: () => {},
};

export function useTradeDrag(): TradeDragContextValue {
  return useContext(TradeDragContext) ?? NOOP_DRAG_CTX;
}

const MAGNETIC_PAD = 14;
const DRAG_THRESHOLD_PX = 6;
const SPARK_ANGLES = [0, 60, 120, 180, 240, 300];

export const TradeDragProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeDrag, setActiveDrag] = useState<ActiveTradeDrag | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredZone, setHoveredZone] = useState<TradeDropZoneId | null>(null);
  const [impactBursts, setImpactBursts] = useState<ImpactBurst[]>([]);
  const prefersReducedMotion = useReducedMotion();

  const dropZonesRef = useRef<Record<TradeDropZoneId, HTMLElement | null>>({
    give: null,
    get: null,
  });
  const dropHandlerRef = useRef<((payload: TradeDropPayload) => void) | null>(null);
  const justDraggedRef = useRef(false);

  const sessionRef = useRef<{
    drag: ActiveTradeDrag;
    startX: number;
    startY: number;
    lastX: number;
    dragging: boolean;
  } | null>(null);

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rawRotate = useMotionValue(0);
  const rotate = useSpring(rawRotate, { stiffness: 320, damping: 24 });

  const hitTestZone = useCallback((clientX: number, clientY: number): TradeDropZoneId | null => {
    for (const zone of ['give', 'get'] as const) {
      const el = dropZonesRef.current[zone];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left - MAGNETIC_PAD &&
        clientX <= rect.right + MAGNETIC_PAD &&
        clientY >= rect.top - MAGNETIC_PAD &&
        clientY <= rect.bottom + MAGNETIC_PAD
      ) {
        return zone;
      }
    }
    return null;
  }, []);

  const spawnBurst = useCallback(
    (bx: number, by: number, resource: Resource, kind: 'snap' | 'remove') => {
      if (prefersReducedMotion) return;
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setImpactBursts((prev) => [...prev.slice(-6), { id, x: bx, y: by, resource, kind }]);
      window.setTimeout(() => {
        setImpactBursts((prev) => prev.filter((b) => b.id !== id));
      }, 320);
    },
    [prefersReducedMotion],
  );

  const registerDropZone = useCallback((zone: TradeDropZoneId, el: HTMLElement | null) => {
    dropZonesRef.current[zone] = el;
  }, []);

  const registerDropHandler = useCallback(
    (handler: ((payload: TradeDropPayload) => void) | null) => {
      dropHandlerRef.current = handler;
    },
    [],
  );

  const startDrag = useCallback(
    (e: React.PointerEvent, drag: ActiveTradeDrag) => {
      if (e.button !== 0) return;
      sessionRef.current = {
        drag,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        dragging: false,
      };
      x.set(e.clientX);
      y.set(e.clientY);
      rawRotate.set(0);
    },
    [x, y, rawRotate],
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s) return;

      const dxFromStart = e.clientX - s.startX;
      const dyFromStart = e.clientY - s.startY;
      if (!s.dragging) {
        if (Math.hypot(dxFromStart, dyFromStart) < DRAG_THRESHOLD_PX) return;
        s.dragging = true;
        setActiveDrag(s.drag);
        setIsDragging(true);
      }

      const vx = e.clientX - s.lastX;
      s.lastX = e.clientX;
      x.set(e.clientX);
      y.set(e.clientY);
      rawRotate.set(prefersReducedMotion ? 0 : Math.max(-18, Math.min(18, vx * 1.25)));

      setHoveredZone(hitTestZone(e.clientX, e.clientY));
    };

    const finishDrag = (clientX: number, clientY: number, cancelled: boolean) => {
      const s = sessionRef.current;
      if (!s) return;
      sessionRef.current = null;

      if (s.dragging) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 80);

        if (!cancelled) {
          const targetZone = hitTestZone(clientX, clientY);
          const target = targetZone ?? 'outside';
          const isValid =
            target === 'give'
              ? s.drag.canDropGive
              : target === 'get'
                ? s.drag.canDropGet
                : s.drag.source === 'give' || s.drag.source === 'get';

          if (isValid) {
            spawnBurst(
              clientX,
              clientY,
              s.drag.resource,
              target === 'outside' ? 'remove' : 'snap',
            );
          }
          dropHandlerRef.current?.({
            resource: s.drag.resource,
            source: s.drag.source,
            target,
          });
        }
      }

      setActiveDrag(null);
      setIsDragging(false);
      setHoveredZone(null);
      rawRotate.set(0);
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e.clientX, e.clientY, false);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e.clientX, e.clientY, true);

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [hitTestZone, prefersReducedMotion, rawRotate, spawnBurst, x, y]);

  const badge = (() => {
    if (!activeDrag) return null;
    if (hoveredZone === 'give') {
      return activeDrag.canDropGive
        ? { kind: 'plus' as const, text: 'OFFER', bg: 'rgba(234, 179, 8, 0.96)', fg: '#1c1308' }
        : { kind: 'ban' as const, text: 'LOCKED', bg: 'rgba(153, 27, 27, 0.96)', fg: '#fecaca' };
    }
    if (hoveredZone === 'get') {
      return activeDrag.canDropGet
        ? { kind: 'plus' as const, text: 'WANT', bg: 'rgba(22, 163, 74, 0.96)', fg: '#f0fdf4' }
        : { kind: 'ban' as const, text: 'LOCKED', bg: 'rgba(153, 27, 27, 0.96)', fg: '#fecaca' };
    }
    if (activeDrag.source === 'give' || activeDrag.source === 'get') {
      return { kind: 'remove' as const, text: 'REMOVE', bg: 'rgba(185, 28, 28, 0.94)', fg: '#fff' };
    }
    return null;
  })();

  const accentColor = activeDrag ? RESOURCE_COLOR[activeDrag.resource] : '#eab308';

  return (
    <TradeDragContext.Provider
      value={{
        activeDrag,
        isDragging,
        hoveredZone,
        justDraggedRef,
        startDrag,
        registerDropZone,
        registerDropHandler,
      }}
    >
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              pointerEvents: 'none',
              zIndex: 9200,
              overflow: 'hidden',
            }}
          >
            {/* Physical Lifted Floating Card */}
            {isDragging && activeDrag && (
              <motion.div
                initial={{ opacity: 0.85 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.12 }}
                style={{
                  position: 'fixed',
                  top: 0,
                  left: 0,
                  x,
                  y,
                  rotate,
                  translateX: '-50%',
                  translateY: '-50%',
                  width: 72,
                  height: 102,
                  borderRadius: 9,
                  border: `2px solid ${hoveredZone ? '#fde047' : accentColor}`,
                  boxShadow: '0 16px 28px rgba(0,0,0,0.65)',
                  overflow: 'visible',
                }}
              >
                {badge && (
                  <div
                    style={{
                      position: 'absolute',
                      top: -24,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      padding: '2px 8px',
                      borderRadius: 4,
                      background: badge.bg,
                      color: badge.fg,
                      fontSize: 12.5,
                      fontWeight: 900,
                      letterSpacing: 0.4,
                      whiteSpace: 'nowrap',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.55)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    {badge.kind === 'plus' && <Plus size={11} strokeWidth={3} aria-hidden="true" />}
                    {badge.kind === 'ban' && <Ban size={11} strokeWidth={2.5} aria-hidden="true" />}
                    {badge.kind === 'remove' && <X size={11} strokeWidth={3} aria-hidden="true" />}
                    <span>{badge.text}</span>
                  </div>
                )}

                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: '100%',
                    borderRadius: 7,
                    overflow: 'hidden',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${activeDrag.resource}`)}
                    alt={RESOURCE_LABEL[activeDrag.resource]}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background:
                        'linear-gradient(135deg, rgba(255,255,255,0.2) 0%, transparent 45%, rgba(0,0,0,0.2) 100%)',
                    }}
                  />
                </div>
              </motion.div>
            )}

            {/* Snappy Drop-Impact Particle Bursts */}
            <AnimatePresence>
              {impactBursts.map((burst) => {
                const color =
                  burst.kind === 'remove' ? '#ef4444' : RESOURCE_COLOR[burst.resource];
                return (
                  <div
                    key={burst.id}
                    style={{
                      position: 'fixed',
                      left: burst.x,
                      top: burst.y,
                      width: 0,
                      height: 0,
                    }}
                  >
                    <motion.div
                      initial={{ scale: 0.25, opacity: 0.85 }}
                      animate={{ scale: 1.9, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.24, ease: 'easeOut' }}
                      style={{
                        position: 'absolute',
                        width: 44,
                        height: 44,
                        marginLeft: -22,
                        marginTop: -22,
                        borderRadius: '50%',
                        border: `2px solid ${color}`,
                      }}
                    />
                    {SPARK_ANGLES.map((deg) => {
                      const rad = (deg * Math.PI) / 180;
                      const dist = 34;
                      return (
                        <motion.div
                          key={deg}
                          initial={{ x: 0, y: 0, scale: 1, opacity: 1, rotate: 45 }}
                          animate={{
                            x: Math.cos(rad) * dist,
                            y: Math.sin(rad) * dist,
                            scale: 0.25,
                            opacity: 0,
                            rotate: 45,
                          }}
                          transition={{ duration: 0.24, ease: 'easeOut' }}
                          style={{
                            position: 'absolute',
                            width: 6,
                            height: 6,
                            marginLeft: -3,
                            marginTop: -3,
                            background: burst.kind === 'remove' ? '#fca5a5' : '#fde047',
                            borderRadius: 1,
                          }}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </AnimatePresence>
          </div>,
          document.body,
        )}
    </TradeDragContext.Provider>
  );
};
