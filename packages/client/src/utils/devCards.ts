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
