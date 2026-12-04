import type { PlayerColor, Resource } from '@catan/shared';

export const COLOR_HEX: Record<
  PlayerColor,
  { fill: string; stroke: string; text: string; pattern: string }
> = {
  red: { fill: '#dc2626', stroke: '#7f1d1d', text: '#ffffff', pattern: '▲' },
  blue: { fill: '#2563eb', stroke: '#1e3a8a', text: '#ffffff', pattern: '●' },
  orange: { fill: '#ea580c', stroke: '#7c2d12', text: '#ffffff', pattern: '◆' },
  white: { fill: '#f1f5f9', stroke: '#334155', text: '#0f172a', pattern: '■' },
  green: { fill: '#16a34a', stroke: '#14532d', text: '#ffffff', pattern: '✚' },
  brown: { fill: '#92400e', stroke: '#451a03', text: '#ffffff', pattern: '★' },
  purple: { fill: '#9333ea', stroke: '#4c1d95', text: '#ffffff', pattern: '✦' },
  pink: { fill: '#ec4899', stroke: '#831843', text: '#ffffff', pattern: '♥' },
  teal: { fill: '#0d9488', stroke: '#134e4a', text: '#ffffff', pattern: '⬡' },
  black: { fill: '#1f2937', stroke: '#cbd5e1', text: '#ffffff', pattern: '⬢' },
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
