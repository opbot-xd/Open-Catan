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
    accent: string;
    badgeBg: string;
  }
> = {
  knight: {
    title: 'Knight',
    shortLabel: 'Knight',
    accent: '#f59e0b',
    badgeBg: 'rgba(245, 158, 11, 0.22)',
  },
  vp: {
    title: 'Victory Point',
    shortLabel: 'Victory Pt',
    accent: '#facc15',
    badgeBg: 'rgba(250, 204, 21, 0.22)',
  },
  roadBuilding: {
    title: 'Road Building',
    shortLabel: 'Road Bldg',
    accent: '#38bdf8',
    badgeBg: 'rgba(56, 189, 248, 0.22)',
  },
  yearOfPlenty: {
    title: 'Year of Plenty',
    shortLabel: 'Yr Plenty',
    accent: '#4ade80',
    badgeBg: 'rgba(74, 222, 128, 0.22)',
  },
  monopoly: {
    title: 'Monopoly',
    shortLabel: 'Monopoly',
    accent: '#d97706',
    badgeBg: 'rgba(217, 119, 6, 0.22)',
  },
};

export function getDevCardShortTitle(
  card: Pick<DevCardInstance, 'id' | 'type'> | DevCardType,
): string {
  if (typeof card === 'string') return DEV_CARD_META[card].shortLabel;
  if (card.type !== 'vp') return DEV_CARD_META[card.type].shortLabel;
  return VP_VARIANTS[vpVariantIndex(card.id)].label;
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
