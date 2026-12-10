import React from 'react';
import type { PlayerColor } from '@catan/shared';
import { COLOR_HEX } from '../../utils/playerColors.js';

interface PieceGlyphProps {
  color: PlayerColor;
  opacity?: number;
  withShadow?: boolean;
}

const OUTER_CASE_COLOR = '#090d16';

export const SettlementGlyph: React.FC<PieceGlyphProps> = React.memo(({
  color,
  opacity = 1,
  withShadow = false,
}) => {
  const pal = COLOR_HEX[color];
  const innerRimColor = color === 'white' ? '#475569' : '#ffffff';
  const hull = '0,-12 12,-2 12,12 -12,12 -12,-2';

  return (
    <g opacity={opacity} filter={withShadow ? 'url(#piece-shadow)' : undefined}>
      {/* Double contrast border */}
      <polygon
        points={hull}
        fill={OUTER_CASE_COLOR}
        stroke={OUTER_CASE_COLOR}
        strokeWidth={4.6}
        strokeLinejoin="round"
      />
      <polygon
        points={hull}
        fill={innerRimColor}
        stroke={innerRimColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {/* Uniform solid house fill */}
      <polygon points={hull} fill={pal.fill} />
    </g>
  );
});

export const CityGlyph: React.FC<PieceGlyphProps> = React.memo(({
  color,
  opacity = 1,
  withShadow = false,
}) => {
  const pal = COLOR_HEX[color];
  const innerRimColor = color === 'white' ? '#475569' : '#ffffff';
  const hull = '-5,-14 4,-5 4,-1 14,-1 14,13 -14,13 -14,-5';

  return (
    <g opacity={opacity} filter={withShadow ? 'url(#piece-shadow)' : undefined}>
      {/* Double contrast border */}
      <polygon
        points={hull}
        fill={OUTER_CASE_COLOR}
        stroke={OUTER_CASE_COLOR}
        strokeWidth={4.6}
        strokeLinejoin="round"
      />
      <polygon
        points={hull}
        fill={innerRimColor}
        stroke={innerRimColor}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {/* Uniform solid city fill */}
      <polygon points={hull} fill={pal.fill} />
    </g>
  );
});
