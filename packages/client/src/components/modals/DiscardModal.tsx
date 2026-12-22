import React, { useEffect, useState } from 'react';
import { emptyResourceCounts, RESOURCES, type Resource, type ResourceCounts } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { soundEngine } from '../../audio/soundEngine.js';
import { wsClient } from '../../net/wsClient.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface DiscardModalProps {
  required: number;
  hand: ResourceCounts;
}

type DragSource = 'hand' | 'discard';

export const DiscardModal: React.FC<DiscardModalProps> = ({ required, hand }) => {
  const [selected, setSelected] = useState<ResourceCounts>(() => emptyResourceCounts());
  const [dragInfo, setDragInfo] = useState<{ resource: Resource; from: DragSource } | null>(null);
  const [dropTarget, setDropTarget] = useState<DragSource | null>(null);

  useEffect(() => {
    setSelected(emptyResourceCounts());
    setDragInfo(null);
    setDropTarget(null);
  }, [required]);

  const totalSelected = RESOURCES.reduce((sum, r) => sum + selected[r], 0);
  const isReady = totalSelected === required;

  const adjust = (r: Resource, delta: number) => {
    setSelected((prev) => {
      const currentTotal = RESOURCES.reduce((sum, key) => sum + prev[key], 0);
      const maxForResource = hand[r];
      const clampedDelta =
        delta > 0 ? Math.min(delta, maxForResource - prev[r], required - currentTotal) : delta;
      const next = Math.max(0, Math.min(maxForResource, prev[r] + clampedDelta));
      if (next === prev[r]) return prev;
      soundEngine.play('cardWhoosh');
      return { ...prev, [r]: next };
    });
  };

  const clearAll = () => {
    if (totalSelected === 0) return;
    setSelected(emptyResourceCounts());
    soundEngine.play('cardWhoosh');
  };

  const fillRandom = () => {
    const remainingNeeded = required - totalSelected;
    if (remainingNeeded <= 0) return;

    const pool: Resource[] = [];
    for (const r of RESOURCES) {
      const avail = hand[r] - selected[r];
      for (let i = 0; i < avail; i++) pool.push(r);
    }
    if (pool.length === 0) return;

    const next = { ...selected };
    for (let i = 0; i < remainingNeeded && pool.length > 0; i++) {
      const idx = Math.floor(Math.random() * pool.length);
      const picked = pool.splice(idx, 1)[0];
      next[picked] += 1;
    }
    setSelected(next);
    soundEngine.play('cardWhoosh');
  };

  const handleDragStart = (
    e: React.DragEvent<HTMLElement>,
    resource: Resource,
    from: DragSource,
  ) => {
    e.dataTransfer.setData('text/plain', `${from}:${resource}`);
    e.dataTransfer.effectAllowed = 'move';
    setDragInfo({ resource, from });
  };

  const handleDragEnd = () => {
    setDragInfo(null);
    setDropTarget(null);
  };

  const handleDropOnDiscard = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropTarget(null);
    const raw = e.dataTransfer.getData('text/plain');
    const [from, res] = raw.split(':') as [DragSource | undefined, Resource | undefined];
    const targetRes = res ?? (dragInfo?.from === 'hand' ? dragInfo.resource : undefined);
    if ((from === 'hand' || dragInfo?.from === 'hand') && targetRes && RESOURCES.includes(targetRes)) {
      adjust(targetRes, 1);
    }
    setDragInfo(null);
  };

  const handleDropOnHand = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropTarget(null);
    const raw = e.dataTransfer.getData('text/plain');
    const [from, res] = raw.split(':') as [DragSource | undefined, Resource | undefined];
    const targetRes = res ?? (dragInfo?.from === 'discard' ? dragInfo.resource : undefined);
    if (
      (from === 'discard' || dragInfo?.from === 'discard') &&
      targetRes &&
      RESOURCES.includes(targetRes)
    ) {
      adjust(targetRes, -1);
    }
    setDragInfo(null);
  };

  // Expand selected counts into individual staged cards for the discard pile
  const stagedCards: { resource: Resource; index: number }[] = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < selected[r]; i++) {
      stagedCards.push({ resource: r, index: i });
    }
  }

  const progressPct = required > 0 ? Math.min(100, (totalSelected / required) * 100) : 100;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 8000,
        padding: 12,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="discard-modal-title"
        className="wood-panel"
        style={{
          width: 'min(540px, 96vw)',
          maxHeight: '92dvh',
          overflowY: 'auto',
          padding: 'clamp(14px, 3vw, 20px)',
          borderColor: isReady ? '#22c55e' : '#ef4444',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {/* Header & Progress */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h3 id="discard-modal-title" style={{ margin: 0, color: '#fecaca', fontSize: 20 }}>
              Robber Rolled a 7 — Discard {required} Cards
            </h3>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 5,
                fontSize: 14.5,
                fontWeight: 800,
                background: isReady ? 'rgba(34, 197, 94, 0.22)' : 'rgba(239, 68, 68, 0.22)',
                color: isReady ? '#86efac' : '#fecaca',
                border: `1px solid ${isReady ? '#22c55e' : '#ef4444'}`,
                whiteSpace: 'nowrap',
              }}
            >
              {totalSelected} / {required}
            </span>
          </div>
          <p style={{ margin: '6px 0 10px', fontSize: 15, color: 'var(--text-muted)' }}>
            Drag cards into the discard pile below, or tap any card to move it.
          </p>
          <div
            role="progressbar"
            aria-valuenow={totalSelected}
            aria-valuemin={0}
            aria-valuemax={required}
            aria-label="Discard progress"
            style={{
              height: 6,
              borderRadius: 5,
              background: 'rgba(0,0,0,0.45)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: '100%',
                background: isReady ? '#22c55e' : '#f59e0b',
                transition: 'width 0.18s ease, background 0.18s ease',
              }}
            />
          </div>
        </div>

        {/* Discard Drop Zone */}
        <div
          onDragOver={(e) => {
            if (dragInfo?.from === 'hand' && totalSelected < required) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropTarget !== 'discard') setDropTarget('discard');
            }
          }}
          onDragEnter={(e) => {
            if (dragInfo?.from === 'hand' && totalSelected < required) {
              e.preventDefault();
              setDropTarget('discard');
            }
          }}
          onDragLeave={() => {
            if (dropTarget === 'discard') setDropTarget(null);
          }}
          onDrop={handleDropOnDiscard}
          style={{
            minHeight: 118,
            padding: 12,
            borderRadius: 12,
            background:
              dropTarget === 'discard'
                ? 'rgba(239, 68, 68, 0.2)'
                : 'rgba(0, 0, 0, 0.35)',
            border:
              dropTarget === 'discard'
                ? '2px dashed #f87171'
                : isReady
                  ? '2px dashed rgba(34, 197, 94, 0.55)'
                  : '2px dashed rgba(212, 168, 92, 0.35)',
            transition: 'background 0.15s ease, border-color 0.15s ease',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--parchment)', letterSpacing: 0.4 }}>
              DISCARD PILE (click or drag back to return)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn"
                disabled={totalSelected === 0}
                onClick={clearAll}
                style={{ padding: '4px 10px', fontSize: 13.5 }}
              >
                Clear
              </button>
              <button
                type="button"
                className="btn"
                disabled={isReady}
                onClick={fillRandom}
                style={{ padding: '4px 10px', fontSize: 13.5 }}
              >
                Auto-Pick
              </button>
            </div>
          </div>

          {stagedCards.length === 0 ? (
            <div
              style={{
                flex: 1,
                minHeight: 68,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                fontSize: 15,
                fontStyle: 'italic',
              }}
            >
              Drop {required} card{required === 1 ? '' : 's'} here to discard
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 2 }}>
              {stagedCards.map(({ resource, index }) => (
                <button
                  key={`${resource}-${index}`}
                  type="button"
                  draggable
                  onDragStart={(e) => handleDragStart(e, resource, 'discard')}
                  onDragEnd={handleDragEnd}
                  onClick={() => adjust(resource, -1)}
                  className="discard-card-enter"
                  title={`Return 1 ${RESOURCE_LABEL[resource]} to hand`}
                  style={{
                    position: 'relative',
                    padding: 0,
                    border: '1px solid rgba(248, 113, 113, 0.7)',
                    borderRadius: 6,
                    background: 'transparent',
                    cursor: 'grab',
                    width: 48,
                    aspectRatio: '54 / 76',
                    overflow: 'hidden',
                    boxShadow: '0 4px 10px rgba(0,0,0,0.45)',
                  }}
                >
                  <img
                    src={assetManager.getUrl(`card_${resource}`)}
                    alt={RESOURCE_LABEL[resource]}
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Player Hand */}
        <div
          onDragOver={(e) => {
            if (dragInfo?.from === 'discard') {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropTarget !== 'hand') setDropTarget('hand');
            }
          }}
          onDragEnter={(e) => {
            if (dragInfo?.from === 'discard') {
              e.preventDefault();
              setDropTarget('hand');
            }
          }}
          onDragLeave={() => {
            if (dropTarget === 'hand') setDropTarget(null);
          }}
          onDrop={handleDropOnHand}
          style={{
            padding: 12,
            borderRadius: 12,
            background: dropTarget === 'hand' ? 'rgba(234, 179, 8, 0.14)' : 'rgba(0,0,0,0.22)',
            border:
              dropTarget === 'hand'
                ? '1px dashed #eab308'
                : '1px solid rgba(255,255,255,0.08)',
            transition: 'background 0.15s ease, border-color 0.15s ease',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10 }}>
            YOUR HAND (drag or tap to discard)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 5 }}>
            {RESOURCES.map((r) => {
              const remaining = hand[r] - selected[r];
              const canAdd = remaining > 0 && !isReady;
              const canRemove = selected[r] > 0;
              return (
                <div
                  key={r}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 6,
                    opacity: hand[r] === 0 ? 0.35 : 1,
                  }}
                >
                  <button
                    key={`card-btn-${r}`}
                    type="button"
                    disabled={!canAdd}
                    draggable={canAdd}
                    onDragStart={(e) => {
                      if (canAdd) handleDragStart(e, r, 'hand');
                    }}
                    onDragEnd={handleDragEnd}
                    onClick={() => {
                      if (canAdd) adjust(r, 1);
                    }}
                    aria-label={`Discard 1 ${RESOURCE_LABEL[r]} (${remaining} remaining)`}
                    title={
                      canAdd
                        ? `Drag or tap to discard 1 ${RESOURCE_LABEL[r]}`
                        : RESOURCE_LABEL[r]
                    }
                    style={{
                      position: 'relative',
                      width: '100%',
                      maxWidth: 74,
                      aspectRatio: '54 / 76',
                      borderRadius: 8,
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      cursor: canAdd ? 'grab' : 'default',
                      opacity: remaining > 0 ? 1 : 0.38,
                      transform:
                        dragInfo?.from === 'hand' && dragInfo.resource === r
                          ? 'scale(0.95)'
                          : 'scale(1)',
                      transition: 'transform 0.12s ease, opacity 0.14s ease',
                    }}
                  >
                    <img
                      src={assetManager.getUrl(`card_${r}`)}
                      alt={RESOURCE_LABEL[r]}
                      draggable={false}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: canAdd
                          ? '1.5px solid rgba(253, 224, 71, 0.55)'
                          : '1px solid rgba(255,255,255,0.14)',
                        boxShadow: canAdd ? '0 4px 12px rgba(0,0,0,0.45)' : 'none',
                      }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        top: -5,
                        right: -5,
                        minWidth: 23,
                        height: 23,
                        borderRadius: 999,
                        background: remaining > 0 ? '#eab308' : '#334155',
                        color: remaining > 0 ? '#1c1308' : '#e2e8f0',
                        fontSize: 13.5,
                        fontWeight: 900,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '0 5px',
                        boxShadow: '0 2px 5px rgba(0,0,0,0.55)',
                      }}
                    >
                      {remaining}
                    </span>
                  </button>

                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--parchment)', textAlign: 'center' }}>
                    {RESOURCE_LABEL[r]}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <button
                      type="button"
                      className="btn"
                      disabled={!canRemove}
                      onClick={() => adjust(r, -1)}
                      aria-label={`Return 1 ${RESOURCE_LABEL[r]}`}
                      style={{ padding: '4px 7px', minWidth: 26, fontSize: 14 }}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={!canAdd}
                      onClick={() => adjust(r, 1)}
                      aria-label={`Discard 1 ${RESOURCE_LABEL[r]}`}
                      style={{ padding: '4px 7px', minWidth: 26, fontSize: 14 }}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Confirm */}
        <button
          type="button"
          className="btn btn-primary"
          disabled={!isReady}
          style={{ width: '100%', padding: '11px 14px', fontSize: 16.5, fontWeight: 700 }}
          onClick={() => wsClient.sendAction({ type: 'discardCards', resources: selected })}
        >
          Confirm Discard ({totalSelected} / {required})
        </button>
      </div>
    </div>
  );
};
