import type { BoardSize, DevCardType, HarborType, PlayerColor, Resource, Terrain } from '../types.js';

export const RESOURCES: readonly Resource[] = ['lumber', 'brick', 'wool', 'grain', 'ore'];

export const MAX_PLAYERS = 8;
export const STANDARD_BOARD_MAX_PLAYERS = 4;

export const PLAYER_COLORS: readonly PlayerColor[] = [
  'red',
  'blue',
  'orange',
  'white',
  'green',
  'brown',
  'purple',
  'pink',
  'teal',
  'black',
];

export const TERRAIN_TO_RESOURCE: Record<Terrain, Resource | null> = {
  forest: 'lumber',
  hills: 'brick',
  pasture: 'wool',
  fields: 'grain',
  mountains: 'ore',
  desert: null,
};

// 5–6 player extension: 30 land hexes in rows 3-4-5-6-5-4-3
export const TERRAIN_BAG: readonly Terrain[] = [
  ...Array<Terrain>(6).fill('forest'),
  ...Array<Terrain>(6).fill('pasture'),
  ...Array<Terrain>(6).fill('fields'),
  ...Array<Terrain>(5).fill('hills'),
  ...Array<Terrain>(5).fill('mountains'),
  ...Array<Terrain>(2).fill('desert'),
];

// 28 number tokens (no 7)
export const NUMBER_TOKENS: readonly number[] = [
  2, 2,
  3, 3, 3,
  4, 4, 4,
  5, 5, 5,
  6, 6, 6,
  8, 8, 8,
  9, 9, 9,
  10, 10, 10,
  11, 11, 11,
  12, 12,
];

// 11 harbors: 6 generic 3:1 + 5 resource-specific 2:1 (config-driven single constant per SPEC §4.1)
export const HARBOR_BAG: readonly HarborType[] = [
  'generic', 'generic', 'generic', 'generic', 'generic', 'generic',
  'lumber', 'brick', 'wool', 'grain', 'ore',
];

export const BANK_INITIAL_COUNT = 24;

export const DEV_DECK_COMPOSITION: Record<DevCardType, number> = {
  knight: 20,
  vp: 5,
  roadBuilding: 3,
  yearOfPlenty: 3,
  monopoly: 3,
};

export const PIECE_LIMITS = {
  settlements: 5,
  cities: 4,
  roads: 15,
} as const;

export const BUILDING_COSTS: Record<'road' | 'settlement' | 'city' | 'devCard', Partial<Record<Resource, number>>> = {
  road: { lumber: 1, brick: 1 },
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  city: { ore: 3, grain: 2 },
  devCard: { ore: 1, wool: 1, grain: 1 },
};

export const PIPS_BY_NUMBER: Record<number, number> = {
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  8: 5,
  9: 4,
  10: 3,
  11: 2,
  12: 1,
};

export const ROW_COUNTS = [3, 4, 5, 6, 5, 4, 3] as const;

export const LARGE_HARBOR_STEPS: readonly number[] = [3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4];

// Classic 4-player board: 19 land hexes in rows 3-4-5-4-3
export const STANDARD_TERRAIN_BAG: readonly Terrain[] = [
  ...Array<Terrain>(4).fill('forest'),
  ...Array<Terrain>(4).fill('pasture'),
  ...Array<Terrain>(4).fill('fields'),
  ...Array<Terrain>(3).fill('hills'),
  ...Array<Terrain>(3).fill('mountains'),
  ...Array<Terrain>(1).fill('desert'),
];

// 18 number tokens (no 7)
export const STANDARD_NUMBER_TOKENS: readonly number[] = [
  2,
  3, 3,
  4, 4,
  5, 5,
  6, 6,
  8, 8,
  9, 9,
  10, 10,
  11, 11,
  12,
];

// 9 harbors: 4 generic 3:1 + 5 resource-specific 2:1
export const STANDARD_HARBOR_BAG: readonly HarborType[] = [
  'generic', 'generic', 'generic', 'generic',
  'lumber', 'brick', 'wool', 'grain', 'ore',
];

// 6 steps of 3 + 3 steps of 4 = 30 coastal edges -> gaps of 2 or 3 edges so no harbor shares a vertex
export const STANDARD_HARBOR_STEPS: readonly number[] = [3, 3, 3, 3, 3, 3, 4, 4, 4];

export const STANDARD_BANK_INITIAL_COUNT = 19;

export const STANDARD_DEV_DECK_COMPOSITION: Record<DevCardType, number> = {
  knight: 14,
  vp: 5,
  roadBuilding: 2,
  yearOfPlenty: 2,
  monopoly: 2,
};

export const STANDARD_ROW_COUNTS = [3, 4, 5, 4, 3] as const;

export interface BoardConfig {
  size: BoardSize;
  maxPlayers: number;
  terrainBag: readonly Terrain[];
  numberTokens: readonly number[];
  harborBag: readonly HarborType[];
  harborSteps: readonly number[];
  bankInitialCount: number;
  devDeckComposition: Record<DevCardType, number>;
  rowCounts: readonly number[];
}

export const BOARD_CONFIGS: Record<BoardSize, BoardConfig> = {
  standard: {
    size: 'standard',
    maxPlayers: STANDARD_BOARD_MAX_PLAYERS,
    terrainBag: STANDARD_TERRAIN_BAG,
    numberTokens: STANDARD_NUMBER_TOKENS,
    harborBag: STANDARD_HARBOR_BAG,
    harborSteps: STANDARD_HARBOR_STEPS,
    bankInitialCount: STANDARD_BANK_INITIAL_COUNT,
    devDeckComposition: STANDARD_DEV_DECK_COMPOSITION,
    rowCounts: STANDARD_ROW_COUNTS,
  },
  large: {
    size: 'large',
    maxPlayers: MAX_PLAYERS,
    terrainBag: TERRAIN_BAG,
    numberTokens: NUMBER_TOKENS,
    harborBag: HARBOR_BAG,
    harborSteps: LARGE_HARBOR_STEPS,
    bankInitialCount: BANK_INITIAL_COUNT,
    devDeckComposition: DEV_DECK_COMPOSITION,
    rowCounts: ROW_COUNTS,
  },
};

export function getBoardConfig(size: BoardSize = 'large'): BoardConfig {
  return BOARD_CONFIGS[size] ?? BOARD_CONFIGS.large;
}
