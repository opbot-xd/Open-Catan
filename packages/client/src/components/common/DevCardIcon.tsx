import React from 'react';
import { Coins, Crown, Route, Swords, Wheat } from 'lucide-react';
import type { DevCardType } from '@catan/shared';

interface DevCardIconProps {
  type: DevCardType;
  size?: number;
  color?: string;
}

export const DevCardIcon: React.FC<DevCardIconProps> = ({
  type,
  size = 12,
  color = 'currentColor',
}) => {
  switch (type) {
    case 'knight':
      return <Swords size={size} color={color} aria-hidden="true" />;
    case 'vp':
      return <Crown size={size} color={color} aria-hidden="true" />;
    case 'roadBuilding':
      return <Route size={size} color={color} aria-hidden="true" />;
    case 'yearOfPlenty':
      return <Wheat size={size} color={color} aria-hidden="true" />;
    case 'monopoly':
      return <Coins size={size} color={color} aria-hidden="true" />;
  }
};
