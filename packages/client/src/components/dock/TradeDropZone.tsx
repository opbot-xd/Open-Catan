import React, { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { RESOURCES, type Resource, type ResourceCounts } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { RESOURCE_COLOR } from '../../utils/playerColors.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { useTradeDrag } from './TradeDragContext.js';

interface TradeDropZoneProps {
  zone: 'give' | 'get';
  title: string;
  subtitle: string;
  counts: ResourceCounts;
  otherCounts: ResourceCounts;
  disabled: boolean;
  onRemoveOne: (r: Resource) => void;
  onClearZone: () => void;
  onStartStagedDrag: (e: React.PointerEvent, r: Resource) => void;
}

export const TradeDropZone: React.FC<TradeDropZoneProps> = ({
  zone,
  title,
  subtitle,
  counts,
  disabled,
  onRemoveOne,
  onClearZone,
  onStartStagedDrag,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { activeDrag, isDragging, hoveredZone, justDraggedRef, registerDropZone } = useTradeDrag();

  useEffect(() => {
    registerDropZone(zone, containerRef.current);
    return () => registerDropZone(zone, null);
  }, [zone, registerDropZone]);

  const tokens = useMemo(() => {
    const list: Array<{ key: string; resource: Resource; index: number }> = [];
    for (const r of RESOURCES) {
      for (let i = 0; i < counts[r]; i++) {
        list.push({ key: `${r}-${i}`, resource: r, index: i });
      }
    }
    return list;
  }, [counts]);

  const totalCount = tokens.length;
  const isGive = zone === 'give';

  const isEligibleTarget =
    !disabled && isDragging && activeDrag
      ? isGive
        ? activeDrag.canDropGive
        : activeDrag.canDropGet
      : false;
  const isHovered = isDragging && hoveredZone === zone;
  const isBlockedHover = isHovered && !isEligibleTarget;

  const baseAccent = isGive ? '#f59e0b' : '#22c55e';
  const borderColor = isBlockedHover
    ? '#ef4444'
    : isHovered && isEligibleTarget
      ? '#fde047'
      : isEligibleTarget
        ? baseAccent
        : totalCount > 0
          ? isGive
            ? 'rgba(245, 158, 11, 0.55)'
            : 'rgba(34, 197, 94, 0.55)'
          : 'rgba(255, 255, 255, 0.14)';

  const bgGradient = isBlockedHover
    ? 'radial-gradient(circle at 50% 50%, rgba(239, 68, 68, 0.25) 0%, rgba(24, 12, 12, 0.7) 100%)'
    : isHovered && isEligibleTarget
      ? isGive
        ? 'radial-gradient(circle at 50% 50%, rgba(245, 158, 11, 0.34) 0%, rgba(28, 18, 10, 0.72) 100%)'
        : 'radial-gradient(circle at 50% 50%, rgba(34, 197, 94, 0.34) 0%, rgba(12, 28, 20, 0.72) 100%)'
      : isGive
        ? 'linear-gradient(180deg, rgba(127, 29, 29, 0.16) 0%, rgba(15, 10, 7, 0.45) 100%)'
        : 'linear-gradient(180deg, rgba(20, 83, 45, 0.18) 0%, rgba(10, 16, 12, 0.45) 100%)';

  // Overlap spacing tightens automatically when > 6 cards
  const cardWidth = 46;
  const cardStep = totalCount <= 1 ? 0 : totalCount <= 4 ? 26 : totalCount <= 6 ? 20 : 13;
  const fanWidth = totalCount > 0 ? cardWidth + (totalCount - 1) * cardStep : 0;

  return (
    <motion.div
      ref={containerRef}
      animate={
        isBlockedHover
          ? { x: [0, -4, 4, -2, 0], scale: 0.99 }
          : isHovered && isEligibleTarget
            ? { x: 0, scale: 1.03 }
            : { x: 0, scale: 1 }
      }
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      className={isEligibleTarget && !isHovered ? 'trade-zone-active-pulse' : undefined}
      style={{
        position: 'relative',
        minHeight: 132,
        padding: '8px 9px',
        borderRadius: 12,
        border: `2px ${totalCount === 0 || isEligibleTarget ? 'dashed' : 'solid'} ${borderColor}`,
        background: bgGradient,
        boxShadow:
          isHovered && isEligibleTarget
            ? `0 0 24px ${baseAccent}55, inset 0 0 18px ${baseAccent}33`
            : 'inset 0 2px 10px rgba(0,0,0,0.4)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 6,
        overflow: 'hidden',
      }}
    >
      {/* Zone Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: isGive ? '#fca5a5' : '#86efac',
              letterSpacing: 0.35,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <span>{title}</span>
            {totalCount > 0 && (
              <span
                style={{
                  padding: '0 6px',
                  borderRadius: 999,
                  background: isGive ? 'rgba(245, 158, 11, 0.25)' : 'rgba(34, 197, 94, 0.25)',
                  color: '#fde047',
                  fontSize: 10.5,
                }}
              >
                {totalCount}
              </span>
            )}
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{subtitle}</div>
        </div>

        {totalCount > 0 && !disabled && (
          <button
            type="button"
            onClick={onClearZone}
            style={{
              background: 'rgba(0,0,0,0.4)',
              border: '1px solid rgba(255,255,255,0.16)',
              borderRadius: 5,
              color: 'var(--text-muted)',
              fontSize: 10,
              fontWeight: 700,
              padding: '2px 6px',
              cursor: 'pointer',
              flexShrink: 0,
            }}
            title="Clear this side"
          >
            Clear
          </button>
        )}
      </div>

      {/* Card Fan Area */}
      <div
        style={{
          flex: 1,
          minHeight: 74,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        }}
      >
        {totalCount === 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              color: isBlockedHover
                ? '#fca5a5'
                : isHovered && isEligibleTarget
                  ? '#fde047'
                  : 'var(--text-muted)',
              fontSize: 11.5,
              fontWeight: 600,
              textAlign: 'center',
              opacity: isHovered ? 1 : 0.78,
            }}
          >
            {isGive ? <ArrowUpRight size={18} /> : <Sparkles size={18} />}
            <span>{isBlockedHover ? 'Cannot place here' : 'Drop cards here'}</span>
          </div>
        ) : (
          <div
            style={{
              position: 'relative',
              width: fanWidth,
              height: 68,
              maxWidth: '100%',
            }}
          >
            <AnimatePresence mode="popLayout">
              {tokens.map((tok, idx) => {
                const fanAngle =
                  totalCount === 1 ? 0 : -14 + (28 / (totalCount - 1)) * idx;
                const arcLift =
                  totalCount <= 2
                    ? 0
                    : Math.abs(idx - (totalCount - 1) / 2) * 1.4;
                return (
                  <motion.button
                    key={tok.key}
                    type="button"
                    layout
                    initial={{ scale: 1.3, y: -20, opacity: 0, rotate: fanAngle * 1.4 }}
                    animate={{ scale: 1, y: arcLift, opacity: 1, rotate: fanAngle }}
                    exit={{ scale: 0.55, y: 16, opacity: 0 }}
                    whileHover={
                      disabled
                        ? undefined
                        : { y: -10, scale: 1.14, rotate: 0, zIndex: 30 }
                    }
                    transition={{ type: 'spring', stiffness: 430, damping: 24 }}
                    onPointerDown={(e) => {
                      if (disabled) return;
                      onStartStagedDrag(e, tok.resource);
                    }}
                    onClick={() => {
                      if (disabled || justDraggedRef.current) return;
                      onRemoveOne(tok.resource);
                    }}
                    title={
                      disabled
                        ? RESOURCE_LABEL[tok.resource]
                        : `Click or drag out to remove 1 ${RESOURCE_LABEL[tok.resource]}`
                    }
                    style={{
                      position: 'absolute',
                      left: idx * cardStep,
                      top: 2,
                      width: cardWidth,
                      height: 64,
                      padding: 0,
                      borderRadius: 6,
                      overflow: 'hidden',
                      border: `1.5px solid ${RESOURCE_COLOR[tok.resource]}`,
                      background: '#1a120b',
                      boxShadow: '0 4px 10px rgba(0,0,0,0.58)',
                      cursor: disabled ? 'default' : 'grab',
                      touchAction: disabled ? undefined : 'none',
                      zIndex: idx + 1,
                    }}
                  >
                    <img
                      src={assetManager.getUrl(`card_${tok.resource}`)}
                      alt={RESOURCE_LABEL[tok.resource]}
                      draggable={false}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </motion.button>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>
    </motion.div>
  );
};
