import React from 'react';
import type { PlayerColor } from '@catan/shared';
import { COLOR_HEX } from '../../utils/playerColors.js';

interface PlayerColorDotProps {
  color: PlayerColor;
  size?: number;
  borderWidth?: number;
}

export const PlayerColorDot: React.FC<PlayerColorDotProps> = ({
  color,
  size = 10,
  borderWidth = 1.5,
}) => {
  const pal = COLOR_HEX[color];
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: pal.fill,
        border: borderWidth > 0 ? `${borderWidth}px solid ${pal.stroke}` : undefined,
        flexShrink: 0,
        display: 'inline-block',
      }}
    />
  );
};
