import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useMotionValue, useSpring } from 'framer-motion';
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
const SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

export const TradeDragProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeDrag, setActiveDrag] = useState<ActiveTradeDrag | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredZone, setHoveredZone] = useState<TradeDropZoneId | null>(null);
  const [impactBursts, setImpactBursts] = useState<ImpactBurst[]>([]);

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
  const rotate = useSpring(rawRotate, { stiffness: 320, damping: 22 });

  const trail1X = useSpring(x, { stiffness: 210, damping: 22 });
  const trail1Y = useSpring(y, { stiffness: 210, damping: 22 });
  const trail2X = useSpring(x, { stiffness: 130, damping: 24 });
  const trail2Y = useSpring(y, { stiffness: 130, damping: 24 });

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

  const spawnBurst = useCallback((bx: number, by: number, resource: Resource, kind: 'snap' | 'remove') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setImpactBursts((prev) => [...prev.slice(-6), { id, x: bx, y: by, resource, kind }]);
    window.setTimeout(() => {
      setImpactBursts((prev) => prev.filter((b) => b.id !== id));
    }, 520);
  }, []);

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
      rawRotate.set(Math.max(-22, Math.min(22, vx * 1.45)));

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
  }, [hitTestZone, rawRotate, spawnBurst, x, y]);

  const badge = (() => {
    if (!activeDrag) return null;
    if (hoveredZone === 'give') {
      return activeDrag.canDropGive
        ? { text: '+ OFFER', bg: 'rgba(234, 179, 8, 0.95)', fg: '#1c1308' }
        : { text: '🚫 LOCKED', bg: 'rgba(153, 27, 27, 0.95)', fg: '#fecaca' };
    }
    if (hoveredZone === 'get') {
      return activeDrag.canDropGet
        ? { text: '+ WANT', bg: 'rgba(22, 163, 74, 0.95)', fg: '#f0fdf4' }
        : { text: '🚫 LOCKED', bg: 'rgba(153, 27, 27, 0.95)', fg: '#fecaca' };
    }
    if (activeDrag.source === 'give' || activeDrag.source === 'get') {
      return { text: '✕ REMOVE', bg: 'rgba(220, 38, 38, 0.92)', fg: '#fff' };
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
            {/* Comet Trail & Floating Card */}
            {isDragging && activeDrag && (
              <>
                <motion.div
                  style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    x: trail2X,
                    y: trail2Y,
                    translateX: '-50%',
                    translateY: '-50%',
                    width: 68,
                    height: 96,
                    borderRadius: 8,
                    opacity: 0.22,
                    scale: 0.86,
                    overflow: 'hidden',
                    filter: 'blur(1px)',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${activeDrag.resource}`)}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </motion.div>

                <motion.div
                  style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    x: trail1X,
                    y: trail1Y,
                    translateX: '-50%',
                    translateY: '-50%',
                    width: 70,
                    height: 99,
                    borderRadius: 8,
                    opacity: 0.4,
                    scale: 0.93,
                    overflow: 'hidden',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${activeDrag.resource}`)}
                    alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </motion.div>

                <motion.div
                  initial={{ scale: 0.85, opacity: 0.8 }}
                  animate={{ scale: 1.08, opacity: 1 }}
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
                    borderRadius: 10,
                    border: `2px solid ${hoveredZone ? '#fde047' : accentColor}`,
                    boxShadow: `0 18px 38px rgba(0,0,0,0.72), 0 0 24px ${accentColor}99`,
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
                        borderRadius: 999,
                        background: badge.bg,
                        color: badge.fg,
                        fontSize: 10.5,
                        fontWeight: 900,
                        letterSpacing: 0.4,
                        whiteSpace: 'nowrap',
                        boxShadow: '0 4px 12px rgba(0,0,0,0.55)',
                      }}
                    >
                      {badge.text}
                    </div>
                  )}

                  <div
                    style={{
                      position: 'relative',
                      width: '100%',
                      height: '100%',
                      borderRadius: 8,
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
                          'linear-gradient(135deg, rgba(255,255,255,0.28) 0%, transparent 45%, rgba(0,0,0,0.2) 100%)',
                      }}
                    />
                  </div>
                </motion.div>
              </>
            )}

            {/* Drop-Impact Particle Bursts */}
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
                      initial={{ scale: 0.2, opacity: 0.9 }}
                      animate={{ scale: 2.3, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.42, ease: 'easeOut' }}
                      style={{
                        position: 'absolute',
                        width: 48,
                        height: 48,
                        marginLeft: -24,
                        marginTop: -24,
                        borderRadius: '50%',
                        border: `2.5px solid ${color}`,
                        boxShadow: `0 0 16px ${color}`,
                      }}
                    />
                    {SPARK_ANGLES.map((deg) => {
                      const rad = (deg * Math.PI) / 180;
                      const dist = 46;
                      return (
                        <motion.div
                          key={deg}
                          initial={{ x: 0, y: 0, scale: 1, opacity: 1, rotate: 45 }}
                          animate={{
                            x: Math.cos(rad) * dist,
                            y: Math.sin(rad) * dist,
                            scale: 0.2,
                            opacity: 0,
                            rotate: 45,
                          }}
                          transition={{ duration: 0.44, ease: 'easeOut' }}
                          style={{
                            position: 'absolute',
                            width: 8,
                            height: 8,
                            marginLeft: -4,
                            marginTop: -4,
                            background: burst.kind === 'remove' ? '#fca5a5' : '#fde047',
                            borderRadius: 1.5,
                            boxShadow: `0 0 8px ${color}`,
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
