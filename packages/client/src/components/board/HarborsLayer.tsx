import React from 'react';
import type { BoardData, Resource } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { RESOURCE_COLOR, RESOURCE_HEX_ART } from '../../utils/playerColors.js';

interface HarborsLayerProps {
  board: BoardData;
}

export const HarborsLayer: React.FC<HarborsLayerProps> = React.memo(({ board }) => (
  <>
    {board.harbors.map((h) => {
      const v1 = board.vertices[h.v1];
      const v2 = board.vertices[h.v2];
      const midX = (v1.x + v2.x) / 2;
      const midY = (v1.y + v2.y) / 2;
      const cx = midX + h.outwardNormal.x * 26;
      const cy = midY + h.outwardNormal.y * 26;
      const ox = midX + h.outwardNormal.x * 69;
      const oy = midY + h.outwardNormal.y * 69;
      const isGeneric = h.type === 'generic';
      const sailColor = isGeneric ? '#334155' : RESOURCE_COLOR[h.type as Resource];

      return (
        <g key={h.id} filter="url(#token-shadow)">
          <line x1={v1.x} y1={v1.y} x2={cx} y2={cy} stroke="#78350f" strokeWidth={5.5} strokeLinecap="round" />
          <line x1={v2.x} y1={v2.y} x2={cx} y2={cy} stroke="#78350f" strokeWidth={5.5} strokeLinecap="round" />
          <line x1={v1.x} y1={v1.y} x2={cx} y2={cy} stroke="#d97706" strokeWidth={2.4} strokeLinecap="round" />
          <line x1={v2.x} y1={v2.y} x2={cx} y2={cy} stroke="#d97706" strokeWidth={2.4} strokeLinecap="round" />

          {/* Classic parchment ship circle + high-contrast dark rate pill */}
          <g transform={`translate(${cx}, ${cy})`}>
            <circle cx={0} cy={0} r={18} fill="#fef3c7" stroke="#78350f" strokeWidth={2.8} />
            <path d="M-11,2 L11,2 L7,9 L-7,9 Z" fill="#78350f" />
            <path d="M-1,-13 L-1,1 L10,-3 Z" fill={sailColor} />
            <rect x={-14} y={9} width={28} height={13} rx={6.5} fill="#0f172a" stroke="#fbbf24" strokeWidth={1.4} />
            <text
              x={0}
              y={18.8}
              textAnchor="middle"
              fill="#fde047"
              fontFamily="system-ui, sans-serif"
              fontWeight={900}
              fontSize={9.5}
            >
              {isGeneric ? '3:1' : '2:1'}
            </text>
          </g>

          {/* Circular central resource medallion (or ? medallion for 3:1) outside the ship circle */}
          {isGeneric ? (
            <g transform={`translate(${ox}, ${oy})`}>
              <circle cx={0} cy={0} r={23} fill="#0f172a" stroke="#fbbf24" strokeWidth={3} />
              <text
                x={0}
                y={10}
                textAnchor="middle"
                fill="#fde047"
                fontFamily="system-ui, sans-serif"
                fontWeight={900}
                fontSize={28}
              >
                ?
              </text>
            </g>
          ) : (
            <g transform={`translate(${ox}, ${oy})`}>
              <circle cx={0} cy={0} r={23} fill="#1c1308" />
              <image
                href={assetManager.getUrl(RESOURCE_HEX_ART[h.type as Resource])}
                x={-34}
                y={-38}
                width={68}
                height={76}
                preserveAspectRatio="xMidYMid slice"
                clipPath="url(#port-circle-clip)"
              />
              <circle cx={0} cy={0} r={23} fill="none" stroke="#fbbf24" strokeWidth={3} />
            </g>
          )}
        </g>
      );
    })}
  </>
));
