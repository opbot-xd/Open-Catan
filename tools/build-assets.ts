import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const SRC_IMGS = path.join(ROOT, 'assets-src', 'resources', 'imgs');
const STRUGGLE_DIR = path.join(ROOT, 'Struggle For Catan');
const DEV_CARDS_DIR = path.join(ROOT, 'dev cards assets');
const OUT_DIR = path.join(ROOT, 'packages', 'client', 'public', 'assets');

const PLAYER_COLORS = {
  red: { fill: '#dc2626', stroke: '#7f1d1d', light: '#fca5a5' },
  blue: { fill: '#2563eb', stroke: '#1e3a8a', light: '#93c5fd' },
  orange: { fill: '#ea580c', stroke: '#7c2d12', light: '#fdba74' },
  white: { fill: '#f1f5f9', stroke: '#475569', light: '#ffffff' },
  green: { fill: '#16a34a', stroke: '#14532d', light: '#86efac' },
  brown: { fill: '#854d0e', stroke: '#422006', light: '#d97706' },
} as const;

const PIPS: Record<number, number> = {
  2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1,
};

function shortHash(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function writeHashedFile(
  manifest: Record<string, string>,
  logicalName: string,
  ext: 'webp' | 'svg' | 'png',
  data: Buffer | string,
): Promise<void> {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const hash = shortHash(buf);
  const safeName = logicalName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${safeName}.${hash}.${ext}`;
  await fs.writeFile(path.join(OUT_DIR, fileName), buf);
  manifest[logicalName] = `/assets/${fileName}`;
}

async function convertPngToWebp(
  srcRel: string,
  maxWidth: number,
  quality = 86,
  struggleFile?: string,
  devCardFile?: string,
): Promise<Buffer | null> {
  if (devCardFile) {
    const dPath = path.join(DEV_CARDS_DIR, devCardFile);
    if (await fileExists(dPath)) {
      return sharp(dPath)
        .resize({ width: maxWidth, withoutEnlargement: true })
        .webp({ quality, alphaQuality: 90 })
        .toBuffer();
    }
  }
  if (struggleFile) {
    const sPath = path.join(STRUGGLE_DIR, struggleFile);
    if (await fileExists(sPath)) {
      return sharp(sPath)
        .resize({ width: maxWidth, withoutEnlargement: true })
        .webp({ quality: 88, alphaQuality: 90 })
        .toBuffer();
    }
  }
  const full = path.join(SRC_IMGS, srcRel);
  if (!(await fileExists(full))) return null;
  return sharp(full)
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality, alphaQuality: 90 })
    .toBuffer();
}

function makeHexSvg(terrain: string): string {
  const palette: Record<string, { bg: string; accent: string; label: string }> = {
    forest: { bg: '#1e4d2b', accent: '#2f7a44', label: 'LUMBER' },
    pasture: { bg: '#6da34d', accent: '#8fc968', label: 'WOOL' },
    fields: { bg: '#d4a024', accent: '#f0c446', label: 'GRAIN' },
    hills: { bg: '#9e472a', accent: '#c45e3c', label: 'BRICK' },
    mountains: { bg: '#5a6470', accent: '#8996a5', label: 'ORE' },
    desert: { bg: '#d8be86', accent: '#b89658', label: 'DESERT' },
    ocean: { bg: '#164e78', accent: '#1e6aa3', label: 'OCEAN' },
  };
  const p = palette[terrain] ?? palette.ocean;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 230">
  <defs>
    <radialGradient id="g-${terrain}" cx="50%" cy="45%" r="65%">
      <stop offset="0%" stop-color="${p.accent}" />
      <stop offset="100%" stop-color="${p.bg}" />
    </radialGradient>
  </defs>
  <polygon points="100,4 196,59 196,171 100,226 4,171 4,59" fill="url(#g-${terrain})" stroke="#2a1f14" stroke-width="4" />
</svg>`;
}

function makeNumberTokenSvg(num: number): string {
  const isRed = num === 6 || num === 8;
  const pips = PIPS[num] ?? 0;
  const fill = isRed ? '#dc2626' : '#111827';
  const spacing = 10.5;
  const startX = 50 - ((pips - 1) * spacing) / 2;
  const dots = Array.from({ length: pips }, (_, i) =>
    `<circle cx="${(startX + i * spacing).toFixed(1)}" cy="78" r="3.6" fill="${fill}" />`,
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <circle cx="50" cy="50" r="47" fill="#fdf3dc" stroke="#3f2b14" stroke-width="5" />
  <circle cx="50" cy="50" r="41" fill="none" stroke="#c8ad7f" stroke-width="1.8" />
  <text x="50" y="59" text-anchor="middle" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="900" font-size="${num >= 10 ? 44 : 50}" letter-spacing="-1" fill="${fill}">${num}</text>
  ${dots}
</svg>`;
}

function makeHarborSvg(kind: string): string {
  const badgeColors: Record<string, { bg: string; label: string }> = {
    generic: { bg: '#334155', label: '3:1' },
    lumber: { bg: '#166534', label: '2:1' },
    brick: { bg: '#9a3412', label: '2:1' },
    wool: { bg: '#4d7c0f', label: '2:1' },
    grain: { bg: '#a16207', label: '2:1' },
    ore: { bg: '#475569', label: '2:1' },
  };
  const b = badgeColors[kind] ?? badgeColors.generic;
  const sub = kind === 'generic' ? 'ANY' : kind.toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90">
  <circle cx="45" cy="45" r="40" fill="#fef3c7" stroke="#78350f" stroke-width="4" />
  <path d="M25,52 L65,52 L57,66 L33,66 Z" fill="#78350f" />
  <path d="M45,16 L45,50 L62,42 Z" fill="${b.bg}" />
  <rect x="21" y="54" width="48" height="22" rx="6" fill="${b.bg}" />
  <text x="45" y="69" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="13" fill="#ffffff">${b.label} ${sub}</text>
</svg>`;
}

function makePieceSvg(kind: 'settlement' | 'city' | 'road', color: keyof typeof PLAYER_COLORS): string {
  const c = PLAYER_COLORS[color];
  if (kind === 'settlement') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <polygon points="32,8 56,28 56,56 8,56 8,28" fill="${c.fill}" stroke="${c.stroke}" stroke-width="4" stroke-linejoin="round" />
  <polygon points="32,8 56,28 32,28" fill="${c.light}" opacity="0.35" />
</svg>`;
  }
  if (kind === 'city') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <polygon points="10,28 24,14 38,28 38,34 54,34 54,56 10,56" fill="${c.fill}" stroke="${c.stroke}" stroke-width="4" stroke-linejoin="round" />
  <rect x="42" y="20" width="12" height="14" fill="${c.fill}" stroke="${c.stroke}" stroke-width="3" />
</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 24">
  <rect x="4" y="4" width="72" height="16" rx="5" fill="${c.fill}" stroke="${c.stroke}" stroke-width="3.5" />
</svg>`;
}

function makeRobberSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
  <ellipse cx="40" cy="68" rx="22" ry="7" fill="rgba(0,0,0,0.45)" />
  <path d="M24,66 C24,44 30,36 40,36 C50,36 56,44 56,66 Z" fill="#1e293b" stroke="#0f172a" stroke-width="3" />
  <circle cx="40" cy="24" r="13" fill="#334155" stroke="#0f172a" stroke-width="3" />
</svg>`;
}

function makeCardSvg(title: string, subtitle: string, bg: string, fg = '#fff'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 200">
  <rect x="4" y="4" width="132" height="192" rx="12" fill="${bg}" stroke="#f5e6c4" stroke-width="5" />
  <rect x="12" y="12" width="116" height="176" rx="8" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2" />
  <text x="70" y="96" text-anchor="middle" font-family="Georgia, serif" font-weight="bold" font-size="18" fill="${fg}">${title}</text>
  <text x="70" y="124" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="${fg}" opacity="0.85">${subtitle}</text>
</svg>`;
}

function makeDiceSvg(face: number): string {
  const coords: Record<number, Array<[number, number]>> = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 26], [72, 26], [28, 50], [72, 50], [28, 74], [72, 74]],
  };
  const pips = (coords[face] ?? [])
    .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="8.5" fill="#1e1b18" />`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect x="5" y="5" width="90" height="90" rx="18" fill="#faf5eb" stroke="#b59e7a" stroke-width="4" />
  ${pips}
</svg>`;
}

async function main(): Promise<void> {
  await fs.rm(OUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUT_DIR, { recursive: true });

  const manifest: Record<string, string> = {};

  // 1. Hex tiles
  const hexMap: Array<[string, string]> = [
    ['hex_forest', 'hexes/vector/forest.png'],
    ['hex_pasture', 'hexes/vector/pasture.png'],
    ['hex_fields', 'hexes/vector/field.png'],
    ['hex_hills', 'hexes/vector/hill.png'],
    ['hex_mountains', 'hexes/vector/mountain.png'],
    ['hex_desert', 'hexes/vector/desert.png'],
  ];
  for (const [logical, rel] of hexMap) {
    const webp = await convertPngToWebp(rel, 480);
    if (webp) {
      await writeHashedFile(manifest, logical, 'webp', webp);
    } else {
      await writeHashedFile(manifest, logical, 'svg', makeHexSvg(logical.replace('hex_', '')));
    }
  }
  await writeHashedFile(manifest, 'hex_ocean', 'svg', makeHexSvg('ocean'));

  // 2. Robber
  const robberWebp = await convertPngToWebp('robber/vector/robber.png', 220);
  if (robberWebp) {
    await writeHashedFile(manifest, 'robber', 'webp', robberWebp);
  } else {
    await writeHashedFile(manifest, 'robber', 'svg', makeRobberSvg());
  }

  // 3. Resource cards + back (prefer Struggle For Catan art when present)
  const resourceMap: Array<[string, string, string, string, string]> = [
    ['card_lumber', 'resources/vector/resources--lumber.png', 'Lumber', '#166534', 'Resource_Wood.png'],
    ['card_brick', 'resources/vector/resources--brick.png', 'Brick', '#9a3412', 'Resource_Brick.png'],
    ['card_wool', 'resources/vector/resources--wool.png', 'Wool', '#4d7c0f', 'Resource_Sheep.png'],
    ['card_grain', 'resources/vector/resources--grain.png', 'Grain', '#a16207', 'Resource_Grain.png'],
    ['card_ore', 'resources/vector/resources--ore.png', 'Ore', '#475569', 'Resource_Ore.png'],
    ['card_back', 'resources/vector/resources--back.png', 'CATAN', '#78350f', 'CardBack1.png'],
  ];
  for (const [logical, rel, label, bg, struggleFile] of resourceMap) {
    const webp = await convertPngToWebp(rel, 320, 88, struggleFile);
    if (webp) {
      await writeHashedFile(manifest, logical, 'webp', webp);
    } else {
      await writeHashedFile(manifest, logical, 'svg', makeCardSvg(label, 'Resource', bg));
    }
  }

  // 4. Dev cards (prefer dev cards assets/ when present)
  const devMap: Array<[string, string, string, string, string?, string?]> = [
    ['dev_back', 'dcs/vector/dcs__back.png', 'DEV', '#312e81', 'CardBack2.png'],
    ['dev_knight', 'dcs/vector/dcs__knight.png', 'Knight', '#7f1d1d', undefined, 'knight.png'],
    ['dev_roadBuilding', 'dcs/vector/dcs__roadBuilding.png', 'Road Building', '#14532d', undefined, 'road building.png'],
    ['dev_yearOfPlenty', 'dcs/vector/dcs__yearOfPlenty.png', 'Year of Plenty', '#065f46', undefined, 'Years of plenty.png'],
    ['dev_monopoly', 'dcs/vector/dcs__monopoly.png', 'Monopoly', '#581c87', undefined, 'monopoly.png'],
    ['dev_vp_greatHall', 'dcs/vector/dcs__university.png', 'Great Hall', '#b45309', undefined, 'great hall vp.png'],
    ['dev_vp_library', 'dcs/vector/dcs__university.png', 'Library', '#b45309', undefined, 'library vp.png'],
    ['dev_vp_market', 'dcs/vector/dcs__university.png', 'Market', '#b45309', undefined, 'market vp.png'],
    ['dev_vp_university', 'dcs/vector/dcs__university.png', 'University', '#b45309', undefined, 'university vp.png'],
  ];
  for (const [logical, rel, label, bg, struggleFile, devCardFile] of devMap) {
    const webp = await convertPngToWebp(rel, 320, 86, struggleFile, devCardFile);
    if (webp) {
      await writeHashedFile(manifest, logical, 'webp', webp);
    } else {
      await writeHashedFile(manifest, logical, 'svg', makeCardSvg(label, 'Development', bg));
    }
  }
  if (manifest.dev_vp_university) {
    manifest.dev_vp = manifest.dev_vp_university;
  }

  // 5. Special cards & building costs
  const specialMap: Array<[string, string, string]> = [
    ['special_longest_road', 'special_cards/vector/road_card.png', 'Longest Road'],
    ['special_largest_army', 'special_cards/vector/army_card.png', 'Largest Army'],
    ['building_costs', 'building_costs_cards/vector/building_costs.png', 'Building Costs'],
    ['logo', 'logo/settlers-of-catan-logo.png', 'CATAN'],
  ];
  for (const [logical, rel, label] of specialMap) {
    const webp = await convertPngToWebp(rel, 360);
    if (webp) {
      await writeHashedFile(manifest, logical, 'webp', webp);
    } else {
      await writeHashedFile(manifest, logical, 'svg', makeCardSvg(label, '2 VP', '#7c2d12'));
    }
  }

  // 6. Dice faces 1..6
  for (let d = 1; d <= 6; d++) {
    const webp = await convertPngToWebp(`dice/vector/dice-${d}.png`, 160);
    if (webp) {
      await writeHashedFile(manifest, `dice_${d}`, 'webp', webp);
    } else {
      await writeHashedFile(manifest, `dice_${d}`, 'svg', makeDiceSvg(d));
    }
  }

  // 7. Number tokens 2..12 (except 7)
  for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]) {
    await writeHashedFile(manifest, `token_${n}`, 'svg', makeNumberTokenSvg(n));
  }

  // 8. Harbors
  for (const h of ['generic', 'lumber', 'brick', 'wool', 'grain', 'ore']) {
    await writeHashedFile(manifest, `harbor_${h}`, 'svg', makeHarborSvg(h));
  }

  // 9. Player pieces for all 6 colors
  for (const color of Object.keys(PLAYER_COLORS) as Array<keyof typeof PLAYER_COLORS>) {
    await writeHashedFile(manifest, `piece_settlement_${color}`, 'svg', makePieceSvg('settlement', color));
    await writeHashedFile(manifest, `piece_city_${color}`, 'svg', makePieceSvg('city', color));
    await writeHashedFile(manifest, `piece_road_${color}`, 'svg', makePieceSvg('road', color));
  }

  await fs.writeFile(
    path.join(OUT_DIR, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );

  console.log(`Built ${Object.keys(manifest).length} assets into ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
