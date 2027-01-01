import React from 'react';
import type { BoardData, PlayerColor } from '@catan/shared';
import type { ConfirmTarget } from '../../store/types.js';
import { COLOR_HEX } from '../../utils/playerColors.js';
import { CityGlyph, SettlementGlyph } from './PieceGlyphs.js';

interface PlacementGhostsLayerProps {
  board: BoardData;
  myColor: PlayerColor;
  legalEdges: Set<string>;
  legalVertices: Set<string>;
  legalCities: Set<string>;
  confirmTarget: ConfirmTarget | null;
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
  confirmTarget,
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
        const isSelected = confirmTarget?.kind === 'freeRoad' && confirmTarget.id === eId;
        const showPreview = isHot || isSelected;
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
              strokeWidth={28}
            />
            {showPreview ? (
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
                  stroke="#090d16"
                  strokeWidth={13}
                  strokeLinecap="round"
                  opacity={0.85}
                  pointerEvents="none"
                />
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={myPalette.halo}
                  strokeWidth={10}
                  strokeLinecap="round"
                  opacity={0.85}
                  pointerEvents="none"
                />
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={myPalette.fill}
                  strokeWidth={7.4}
                  strokeLinecap="round"
                  opacity={0.92}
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
        const isSelected =
          (confirmTarget?.kind === 'settlement' || confirmTarget?.kind === 'setupSettlement') &&
          confirmTarget.id === vId;
        const showPreview = isHot || isSelected;
        return (
          <g
            key={`legal-v-${vId}`}
            transform={`translate(${v.x}, ${v.y})`}
            onClick={() => onVertexClick(vId)}
            onMouseEnter={() => setHoverVertex(vId)}
            onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
            style={{ cursor: 'pointer' }}
          >
            <circle r={24} fill="transparent" />
            {showPreview ? (
              <>
                <circle
                  r={15}
                  fill="rgba(253, 224, 71, 0.25)"
                  stroke="#fde047"
                  strokeWidth={2}
                  pointerEvents="none"
                />
                <g pointerEvents="none">
                  <SettlementGlyph color={myColor} opacity={0.82} />
                </g>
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
        const isSelected = confirmTarget?.kind === 'city' && confirmTarget.id === vId;
        const showPreview = isHot || isSelected;
        return (
          <g
            key={`legal-c-${vId}`}
            transform={`translate(${v.x}, ${v.y})`}
            onClick={() => onVertexClick(vId)}
            onMouseEnter={() => setHoverVertex(vId)}
            onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
            style={{ cursor: 'pointer' }}
          >
            <circle r={24} fill="transparent" />
            <circle
              r={showPreview ? 18 : 15}
              fill={showPreview ? 'rgba(253, 224, 71, 0.28)' : 'rgba(250, 204, 21, 0.2)'}
              stroke="#fde047"
              strokeWidth={2.5}
              strokeDasharray="4 3"
              pointerEvents="none"
            />
            {showPreview && (
              <g pointerEvents="none">
                <CityGlyph color={myColor} opacity={0.85} />
              </g>
            )}
          </g>
        );
      })}
    </>
  );
});
