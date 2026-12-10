import React from 'react';
import type { BoardData, PublicPlayerState } from '@catan/shared';
import { COLOR_HEX } from '../../utils/playerColors.js';
import { CityGlyph, SettlementGlyph } from './PieceGlyphs.js';

interface PiecesLayerProps {
  board: BoardData;
  players: Record<string, PublicPlayerState>;
  longestHolder: string | null;
  showShimmer: boolean;
  colorblindMode: boolean;
}

export const PiecesLayer: React.FC<PiecesLayerProps> = React.memo(({
  board,
  players,
  longestHolder,
  showShimmer,
  colorblindMode,
}) => {
  const playerList = Object.values(players);

  return (
    <>
      {/* Roads */}
      {playerList.flatMap((p) => {
        const pal = COLOR_HEX[p.color];
        const isWhite = p.color === 'white';
        const isLongest = showShimmer && longestHolder === p.id;
        return p.pieces.roads.map((eId) => {
          const [v1Id, v2Id] = board.edgeToVertices[eId];
          const v1 = board.vertices[v1Id];
          const v2 = board.vertices[v2Id];
          return (
            <g key={`road-${eId}`}>
              <line
                x1={v1.x}
                y1={v1.y + 2.5}
                x2={v2.x}
                y2={v2.y + 2.5}
                stroke="rgba(0, 0, 0, 0.5)"
                strokeWidth={15.5}
                strokeLinecap="round"
              />
              <line
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke="#090d16"
                strokeWidth={13.5}
                strokeLinecap="round"
              />
              <line
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke={pal.halo}
                strokeWidth={10.2}
                strokeLinecap="round"
              />
              <line
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke={pal.fill}
                strokeWidth={7.4}
                strokeLinecap="round"
              />
              {!isWhite && (
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke="rgba(255, 255, 255, 0.28)"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              )}
              {isLongest && (
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke="#fde047"
                  strokeWidth={4}
                  strokeLinecap="round"
                  className="longest-road-shimmer"
                />
              )}
            </g>
          );
        });
      })}

      {/* Settlements & Cities */}
      {playerList.flatMap((p) => {
        const pal = COLOR_HEX[p.color];
        return [
          ...p.pieces.settlements.map((vId) => {
            const v = board.vertices[vId];
            return (
              <g key={`set-${vId}`} transform={`translate(${v.x}, ${v.y})`}>
                <circle cx={0} cy={0} r={6} fill="none" stroke="#f5e9d0" className="dust-ring" />
                <g className="piece-drop">
                  <SettlementGlyph color={p.color} withShadow />
                </g>
                {colorblindMode && (
                  <text
                    x={0}
                    y={7}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={900}
                    fill={pal.text}
                    stroke="#000"
                    strokeWidth={0.6}
                  >
                    {pal.pattern}
                  </text>
                )}
              </g>
            );
          }),
          ...p.pieces.cities.map((vId) => {
            const v = board.vertices[vId];
            return (
              <g key={`city-${vId}`} transform={`translate(${v.x}, ${v.y})`}>
                <circle cx={0} cy={0} r={8} fill="none" stroke="#fde047" className="dust-ring" />
                <g className="piece-drop">
                  <CityGlyph color={p.color} withShadow />
                </g>
                {colorblindMode && (
                  <text
                    x={0}
                    y={8}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={900}
                    fill={pal.text}
                    stroke="#000"
                    strokeWidth={0.6}
                  >
                    {pal.pattern}
                  </text>
                )}
              </g>
            );
          }),
        ];
      })}
    </>
  );
});
