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

  const baseAccent = isGive ? '#d97706' : '#2b5e44';
  const borderColor = isBlockedHover
    ? '#ef4444'
    : isHovered && isEligibleTarget
      ? '#fde047'
      : isEligibleTarget
        ? '#eab308'
        : totalCount > 0
          ? isGive
            ? 'rgba(217, 119, 6, 0.6)'
            : 'rgba(43, 94, 68, 0.85)'
          : 'rgba(212, 168, 92, 0.24)';

  const bgGradient = isBlockedHover
    ? 'linear-gradient(180deg, rgba(127, 29, 29, 0.36) 0%, rgba(24, 12, 12, 0.72) 100%)'
    : isHovered && isEligibleTarget
      ? isGive
        ? 'linear-gradient(180deg, rgba(146, 64, 14, 0.36) 0%, rgba(30, 19, 11, 0.72) 100%)'
        : 'linear-gradient(180deg, rgba(30, 77, 55, 0.45) 0%, rgba(16, 32, 24, 0.72) 100%)'
      : isGive
        ? 'linear-gradient(180deg, rgba(92, 34, 20, 0.24) 0%, rgba(22, 15, 10, 0.52) 100%)'
        : 'linear-gradient(180deg, rgba(22, 59, 42, 0.34) 0%, rgba(14, 24, 18, 0.52) 100%)';

  const cardWidth = 46;
  const cardStep = totalCount <= 1 ? 0 : totalCount <= 4 ? 26 : totalCount <= 6 ? 20 : 13;
  const fanWidth = totalCount > 0 ? cardWidth + (totalCount - 1) * cardStep : 0;

  return (
    <motion.div
      ref={containerRef}
      animate={
        isBlockedHover
          ? { x: [0, -4, 4, -2, 0], y: 0 }
          : isHovered && isEligibleTarget
            ? { x: 0, y: -1 }
            : { x: 0, y: 0 }
      }
      transition={{ duration: 0.16, ease: 'easeOut' }}
      style={{
        position: 'relative',
        minHeight: 132,
        padding: '8px 9px',
        borderRadius: 10,
        border: `2px ${totalCount === 0 || isEligibleTarget ? 'dashed' : 'solid'} ${borderColor}`,
        background: bgGradient,
        boxShadow:
          isHovered && isEligibleTarget
            ? `0 6px 18px rgba(0,0,0,0.48), inset 0 0 0 1px ${baseAccent}88`
            : 'inset 0 2px 10px rgba(0,0,0,0.45)',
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
                  borderRadius: 4,
                  background: isGive ? 'rgba(217, 119, 6, 0.28)' : 'rgba(34, 197, 94, 0.22)',
                  color: '#fde047',
                  fontSize: 10.5,
                }}
              >
                {totalCount}
              </span>
            )}
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{subtitle}</div>
        </div>

        {totalCount > 0 && !disabled && (
          <button
            type="button"
            onClick={onClearZone}
            aria-label={`Clear ${title.toLowerCase()} cards`}
            style={{
              background: 'rgba(0,0,0,0.4)',
              border: '1px solid rgba(255,255,255,0.16)',
              borderRadius: 5,
              color: 'var(--text-muted)',
              fontSize: 10.5,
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
              opacity: isHovered ? 1 : 0.82,
            }}
          >
            {isGive ? (
              <ArrowUpRight size={18} aria-hidden="true" />
            ) : (
              <Sparkles size={18} aria-hidden="true" />
            )}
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
                    aria-label={
                      disabled
                        ? RESOURCE_LABEL[tok.resource]
                        : `Remove 1 ${RESOURCE_LABEL[tok.resource]} from ${title.toLowerCase()}`
                    }
                    initial={{ y: -14, opacity: 0, rotate: fanAngle * 1.2 }}
                    animate={{ y: arcLift, opacity: 1, rotate: fanAngle }}
                    exit={{ y: 12, opacity: 0 }}
                    whileHover={
                      disabled
                        ? undefined
                        : { y: -8, rotate: 0, zIndex: 30 }
                    }
                    transition={{ duration: 0.18, ease: 'easeOut' }}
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
