import crypto from 'node:crypto';
import {
  RESOURCES,
  type ActionRngContext,
  type BoardData,
  type PlayerState,
  type ResourceCounts,
} from '@catan/shared';

export function makeCryptoRng(): ActionRngContext {
  return {
    rollDice: () => ({
      d1: crypto.randomInt(1, 7),
      d2: crypto.randomInt(1, 7),
      seed: crypto.randomBytes(6).toString('hex'),
      rollId: crypto.randomUUID().slice(0, 12),
    }),
    pickIndex: (len: number) => (len > 0 ? crypto.randomInt(len) : 0),
    nextId: () => crypto.randomUUID().slice(0, 10),
  };
}

export function pickRandomDesertHex(board: BoardData): string {
  const deserts = board.hexOrder.filter((id) => board.hexes[id].terrain === 'desert');
  return deserts.length > 0
    ? deserts[crypto.randomInt(deserts.length)]
    : board.hexOrder[0];
}

export function buildRandomDiscardSelection(
  player: PlayerState,
  required: number,
): Partial<ResourceCounts> {
  const pool: (keyof ResourceCounts)[] = [];
  for (const r of RESOURCES) {
    for (let i = 0; i < player.resources[r]; i++) pool.push(r);
  }
  const chosen: Partial<ResourceCounts> = {};
  for (let i = 0; i < required && pool.length > 0; i++) {
    const idx = crypto.randomInt(pool.length);
    const picked = pool.splice(idx, 1)[0];
    chosen[picked] = (chosen[picked] ?? 0) + 1;
  }
  return chosen;
}
