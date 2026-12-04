import React from 'react';
import { RESOURCES, type Resource, type ResourceCounts } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface ResourceCounterListProps {
  title: string;
  titleColor: string;
  counts: ResourceCounts;
  otherCounts: ResourceCounts;
  disabled: boolean;
  maxForResource?: (r: Resource) => number;
  onDecrement: (r: Resource) => void;
  onIncrement: (r: Resource) => void;
}

export const ResourceCounterList: React.FC<ResourceCounterListProps> = ({
  title,
  titleColor,
  counts,
  otherCounts,
  disabled,
  maxForResource,
  onDecrement,
  onIncrement,
}) => (
  <div>
    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: titleColor }}>
      {title}
    </div>
    {RESOURCES.map((r) => {
      const val = counts[r];
      const max = maxForResource ? maxForResource(r) : Infinity;
      const blockedByOverlap = otherCounts[r] > 0;
      return (
        <div
          key={r}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '5px 7px',
            marginBottom: 6,
            borderRadius: 8,
            background: val > 0 ? 'rgba(234, 179, 8, 0.14)' : 'rgba(255,255,255,0.03)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <img
              src={assetManager.getUrl(`card_${r}`)}
              alt={RESOURCE_LABEL[r]}
              style={{ width: 20, height: 28, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
            />
            <span style={{ fontSize: 14, fontWeight: 600 }}>{RESOURCE_LABEL[r]}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              className="btn"
              style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
              disabled={disabled || val <= 0}
              onClick={() => onDecrement(r)}
            >
              −
            </button>
            <span
              style={{
                minWidth: 22,
                textAlign: 'center',
                fontSize: 14.5,
                fontWeight: 800,
                color: val > 0 ? '#fde047' : 'var(--text-main)',
              }}
            >
              {val}
            </span>
            <button
              className="btn"
              style={{ width: 32, height: 30, padding: 0, fontSize: 17, fontWeight: 800 }}
              disabled={disabled || val >= max || blockedByOverlap}
              title={blockedByOverlap ? 'Cannot offer and request the same resource' : undefined}
              onClick={() => onIncrement(r)}
            >
              +
            </button>
          </div>
        </div>
      );
    })}
  </div>
);
