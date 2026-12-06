import type { DevCardInstance, DevCardType } from '@catan/shared';

const VP_VARIANTS = [
  { assetKey: 'dev_vp_greatHall', label: 'Great Hall' },
  { assetKey: 'dev_vp_library', label: 'Library' },
  { assetKey: 'dev_vp_market', label: 'Market' },
  { assetKey: 'dev_vp_university', label: 'University' },
] as const;

const DEV_TYPE_LABELS: Record<DevCardType, string> = {
  knight: 'Knight',
  vp: 'Victory Point',
  roadBuilding: 'Road Building',
  yearOfPlenty: 'Year of Plenty',
  monopoly: 'Monopoly',
};

function vpVariantIndex(cardId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < cardId.length; i++) {
    hash ^= cardId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % VP_VARIANTS.length;
}

export const DEV_CARD_META: Record<
  DevCardType,
  {
    title: string;
    shortLabel: string;
    description: string;
    accent: string;
    badgeBg: string;
    icon: string;
  }
> = {
  knight: {
    title: 'Knight',
    shortLabel: 'Knight',
    description:
      'Move the robber and steal 1 random resource from an adjacent player. Counts toward Largest Army.',
    accent: '#f59e0b',
    badgeBg: 'rgba(245, 158, 11, 0.22)',
    icon: '⚔️',
  },
  vp: {
    title: 'Victory Point',
    shortLabel: 'Victory Pt',
    description:
      '+1 hidden Victory Point — automatically counted toward winning on your turn.',
    accent: '#facc15',
    badgeBg: 'rgba(250, 204, 21, 0.22)',
    icon: '👑',
  },
  roadBuilding: {
    title: 'Road Building',
    shortLabel: 'Road Bldg',
    description: 'Place 2 roads immediately at no resource cost.',
    accent: '#38bdf8',
    badgeBg: 'rgba(56, 189, 248, 0.22)',
    icon: '🛣️',
  },
  yearOfPlenty: {
    title: 'Year of Plenty',
    shortLabel: 'Yr Plenty',
    description: 'Take any 2 resource cards of your choice from the bank.',
    accent: '#4ade80',
    badgeBg: 'rgba(74, 222, 128, 0.22)',
    icon: '🌾',
  },
  monopoly: {
    title: 'Monopoly',
    shortLabel: 'Monopoly',
    description: 'Name 1 resource — every opponent gives you all cards of that resource.',
    accent: '#c084fc',
    badgeBg: 'rgba(192, 132, 252, 0.22)',
    icon: '💰',
  },
};

export function getDevCardShortTitle(
  card: Pick<DevCardInstance, 'id' | 'type'> | DevCardType,
): string {
  if (typeof card === 'string') return DEV_CARD_META[card].shortLabel;
  if (card.type !== 'vp') return DEV_CARD_META[card.type].shortLabel;
  return VP_VARIANTS[vpVariantIndex(card.id)].label;
}

export function getDevCardDescription(type: DevCardType): string {
  return DEV_CARD_META[type].description;
}

export function getDevCardAssetKey(
  card: Pick<DevCardInstance, 'id' | 'type'> | DevCardType,
): string {
  if (typeof card === 'string') return `dev_${card}`;
  if (card.type !== 'vp') return `dev_${card.type}`;
  return VP_VARIANTS[vpVariantIndex(card.id)].assetKey;
}

export function getDevCardLabel(
  card: Pick<DevCardInstance, 'id' | 'type'> | DevCardType,
): string {
  if (typeof card === 'string') return DEV_TYPE_LABELS[card];
  if (card.type !== 'vp') return DEV_TYPE_LABELS[card.type];
  return `${VP_VARIANTS[vpVariantIndex(card.id)].label} (+1 VP)`;
}
