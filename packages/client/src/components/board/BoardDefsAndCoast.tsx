import React from 'react';
import { hexCornerPoint, HEX_SIZE, type BoardData } from '@catan/shared';

interface BoardDefsAndCoastProps {
  board: BoardData;
}

const COAST_LAYERS = [
  { keyPrefix: 'coast-outer', stroke: '#2a1a0e', strokeWidth: 22 },
  { keyPrefix: 'coast-sand', stroke: '#e9d2a2', strokeWidth: 14 },
  { keyPrefix: 'coast-trim', stroke: '#a67432', strokeWidth: 8 },
] as const;

export const BoardDefsAndCoast: React.FC<BoardDefsAndCoastProps> = React.memo(({ board }) => (
  <>
    <defs>
      {board.hexOrder.map((hId) => {
        const hex = board.hexes[hId];
        const pts = Array.from({ length: 6 }, (_, i) => {
          const p = hexCornerPoint(hex.center, i, HEX_SIZE + 0.5);
          return `${p.x},${p.y}`;
        }).join(' ');
        return (
          <clipPath key={`clip-${hId}`} id={`hex-clip-${hId}`}>
            <polygon points={pts} />
          </clipPath>
        );
      })}
      <filter id="glow-gold" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="5.5" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="glow-white" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="6" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="token-shadow" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="2" stdDeviation="2.2" floodColor="#000000" floodOpacity="0.65" />
      </filter>
      <filter id="piece-shadow" x="-45%" y="-45%" width="190%" height="190%">
        <feDropShadow dx="0" dy="3" stdDeviation="2.6" floodColor="#000000" floodOpacity="0.82" />
      </filter>
      <clipPath id="port-circle-clip">
        <circle cx="0" cy="0" r="23" />
      </clipPath>
    </defs>

    {/* Thick Island Coastline Boundary */}
    <g pointerEvents="none">
      {COAST_LAYERS.map((layer) =>
        board.coastalEdges.map((eId) => {
          const [v1Id, v2Id] = board.edgeToVertices[eId];
          const v1 = board.vertices[v1Id];
          const v2 = board.vertices[v2Id];
          return (
            <line
              key={`${layer.keyPrefix}-${eId}`}
              x1={v1.x}
              y1={v1.y}
              x2={v2.x}
              y2={v2.y}
              stroke={layer.stroke}
              strokeWidth={layer.strokeWidth}
              strokeLinecap="round"
            />
          );
        }),
      )}
    </g>
  </>
));
