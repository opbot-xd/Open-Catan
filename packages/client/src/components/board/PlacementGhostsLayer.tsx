import React from 'react';
import type { BoardData, PlayerColor } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { COLOR_HEX } from '../../utils/playerColors.js';

interface PlacementGhostsLayerProps {
  board: BoardData;
  myColor: PlayerColor;
  legalEdges: Set<string>;
  legalVertices: Set<string>;
  legalCities: Set<string>;
  hoverEdge: string | null;
  hoverVertex: string | null;
  setHoverEdge: React.Dispatch<React.SetStateAction<string | null>>;
  setHoverVertex: React.Dispatch<React.SetStateAction<string | null>>;
  onEdgeClick: (edgeId: string) => void;
  onVertexClick: (vertexId: string) => void;
}

export const PlacementGhostsLayer: React.FC<PlacementGhostsLayerProps> = React.memo(({
  board,
  myColor,
  legalEdges,
  legalVertices,
  legalCities,
  hoverEdge,
  hoverVertex,
  setHoverEdge,
  setHoverVertex,
  onEdgeClick,
  onVertexClick,
}) => {
  const myPalette = COLOR_HEX[myColor];

  return (
    <>
      {/* Legal Road Ghosts */}
      {Array.from(legalEdges).map((eId) => {
        const [v1Id, v2Id] = board.edgeToVertices[eId];
        const v1 = board.vertices[v1Id];
        const v2 = board.vertices[v2Id];
        const isHot = hoverEdge === eId;
        return (
          <g
            key={`legal-e-${eId}`}
            onClick={() => onEdgeClick(eId)}
            onMouseEnter={() => setHoverEdge(eId)}
            onMouseLeave={() => setHoverEdge((cur) => (cur === eId ? null : cur))}
            style={{ cursor: 'pointer' }}
          >
            <line
              x1={v1.x}
              y1={v1.y}
              x2={v2.x}
              y2={v2.y}
              stroke="transparent"
              strokeWidth={22}
            />
            {isHot ? (
              <>
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke="#fde047"
                  strokeWidth={14}
                  strokeLinecap="round"
                  opacity={0.35}
                  pointerEvents="none"
                />
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={myPalette.stroke}
                  strokeWidth={11}
                  strokeLinecap="round"
                  opacity={0.78}
                  pointerEvents="none"
                />
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={myPalette.fill}
                  strokeWidth={7}
                  strokeLinecap="round"
                  opacity={0.88}
                  pointerEvents="none"
                />
              </>
            ) : (
              <line
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke="#fde047"
                strokeWidth={6}
                strokeLinecap="round"
                strokeDasharray="5 5"
                opacity={0.6}
              />
            )}
          </g>
        );
      })}

      {/* Legal Settlement Ghosts */}
      {Array.from(legalVertices).map((vId) => {
        const v = board.vertices[vId];
        const isHot = hoverVertex === vId;
        return (
          <g
            key={`legal-v-${vId}`}
            transform={`translate(${v.x}, ${v.y})`}
            onClick={() => onVertexClick(vId)}
            onMouseEnter={() => setHoverVertex(vId)}
            onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
            style={{ cursor: 'pointer' }}
          >
            <circle r={18} fill="transparent" />
            {isHot ? (
              <>
                <circle
                  r={15}
                  fill="rgba(253, 224, 71, 0.25)"
                  stroke="#fde047"
                  strokeWidth={2}
                  pointerEvents="none"
                />
                <image
                  href={assetManager.getUrl(`piece_settlement_${myColor}`)}
                  x={-17}
                  y={-18}
                  width={34}
                  height={34}
                  opacity={0.78}
                  pointerEvents="none"
                />
              </>
            ) : (
              <circle
                r={7}
                fill="rgba(250, 204, 21, 0.35)"
                stroke="#fde047"
                strokeWidth={2.5}
              />
            )}
          </g>
        );
      })}

      {/* Legal City Ghosts */}
      {Array.from(legalCities).map((vId) => {
        const v = board.vertices[vId];
        const isHot = hoverVertex === vId;
        return (
          <g
            key={`legal-c-${vId}`}
            transform={`translate(${v.x}, ${v.y})`}
            onClick={() => onVertexClick(vId)}
            onMouseEnter={() => setHoverVertex(vId)}
            onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
            style={{ cursor: 'pointer' }}
          >
            <circle
              r={isHot ? 18 : 15}
              fill={isHot ? 'rgba(253, 224, 71, 0.28)' : 'rgba(250, 204, 21, 0.2)'}
              stroke="#fde047"
              strokeWidth={2.5}
              strokeDasharray="4 3"
            />
            {isHot && (
              <image
                href={assetManager.getUrl(`piece_city_${myColor}`)}
                x={-20}
                y={-21}
                width={40}
                height={40}
                opacity={0.82}
                pointerEvents="none"
              />
            )}
          </g>
        );
      })}
    </>
  );
});
