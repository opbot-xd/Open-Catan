import type { PlayerColor, Resource } from '@catan/shared';

export interface PlayerColorPalette {
  fill: string;
  stroke: string;
  light: string;
  shade: string;
  halo: string;
  text: string;
  pattern: string;
}

export const COLOR_HEX: Record<PlayerColor, PlayerColorPalette> = {
  red: {
    fill: '#ef4444',
    stroke: '#7f1d1d',
    light: '#fca5a5',
    shade: '#b91c1c',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '▲',
  },
  blue: {
    fill: '#3b82f6',
    stroke: '#1e3a8a',
    light: '#93c5fd',
    shade: '#1d4ed8',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '●',
  },
  orange: {
    fill: '#f97316',
    stroke: '#7c2d12',
    light: '#fdba74',
    shade: '#c2410c',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '◆',
  },
  white: {
    fill: '#f8fafc',
    stroke: '#334155',
    light: '#ffffff',
    shade: '#cbd5e1',
    halo: '#334155',
    text: '#0f172a',
    pattern: '■',
  },
  green: {
    fill: '#22c55e',
    stroke: '#14532d',
    light: '#86efac',
    shade: '#15803d',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '✚',
  },
  brown: {
    fill: '#b45309',
    stroke: '#451a03',
    light: '#f59e0b',
    shade: '#78350f',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '★',
  },
  purple: {
    fill: '#a855f7',
    stroke: '#4c1d95',
    light: '#d8b4fe',
    shade: '#7e22ce',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '✦',
  },
  pink: {
    fill: '#f472b6',
    stroke: '#831843',
    light: '#fbcfe8',
    shade: '#db2777',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '♥',
  },
  teal: {
    fill: '#14b8a6',
    stroke: '#134e4a',
    light: '#5eead4',
    shade: '#0f766e',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '⬡',
  },
  black: {
    fill: '#1f2937',
    stroke: '#030712',
    light: '#4b5563',
    shade: '#111827',
    halo: '#ffffff',
    text: '#ffffff',
    pattern: '⬢',
  },
};

export const RESOURCE_COLOR: Record<Resource, string> = {
  lumber: '#15803d',
  brick: '#b45309',
  wool: '#65a30d',
  grain: '#ca8a04',
  ore: '#475569',
};

export const RESOURCE_HEX_ART: Record<Resource, string> = {
  lumber: 'hex_forest',
  brick: 'hex_hills',
  wool: 'hex_pasture',
  grain: 'hex_fields',
  ore: 'hex_mountains',
};
