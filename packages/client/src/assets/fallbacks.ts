const PLAYER_COLOR_MAP: Record<string, { fill: string; stroke: string }> = {
  red: { fill: '#dc2626', stroke: '#7f1d1d' },
  blue: { fill: '#2563eb', stroke: '#1e3a8a' },
  orange: { fill: '#ea580c', stroke: '#7c2d12' },
  white: { fill: '#f1f5f9', stroke: '#475569' },
  green: { fill: '#16a34a', stroke: '#14532d' },
  brown: { fill: '#854d0e', stroke: '#422006' },
  purple: { fill: '#9333ea', stroke: '#4c1d95' },
  pink: { fill: '#ec4899', stroke: '#831843' },
  teal: { fill: '#0d9488', stroke: '#134e4a' },
  black: { fill: '#1f2937', stroke: '#cbd5e1' },
};

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function getFallbackAssetUri(key: string): string {
  if (key.startsWith('hex_')) {
    const t = key.slice(4);
    const colors: Record<string, string> = {
      forest: '#1e4d2b',
      pasture: '#6da34d',
      fields: '#d4a024',
      hills: '#9e472a',
      mountains: '#5a6470',
      desert: '#d8be86',
      ocean: '#164e78',
    };
    const bg = colors[t] ?? '#164e78';
    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 230"><polygon points="100,4 196,59 196,171 100,226 4,171 4,59" fill="${bg}" stroke="#2a1f14" stroke-width="4"/></svg>`,
    );
  }
  if (key.startsWith('token_')) {
    const num = Number(key.slice(6));
    const fill = num === 6 || num === 8 ? '#dc2626' : '#111827';
    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" fill="#fdf3dc" stroke="#3f2b14" stroke-width="5"/><text x="50" y="60" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="900" font-size="${num >= 10 ? 44 : 50}" fill="${fill}">${num}</text></svg>`,
    );
  }
  if (key.startsWith('piece_')) {
    const [, kind, color] = key.split('_');
    const c = PLAYER_COLOR_MAP[color] ?? PLAYER_COLOR_MAP.red;
    if (kind === 'settlement') {
      return svgToDataUri(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><polygon points="32,8 56,28 56,56 8,56 8,28" fill="${c.fill}" stroke="${c.stroke}" stroke-width="4"/></svg>`,
      );
    }
    if (kind === 'city') {
      return svgToDataUri(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><polygon points="10,28 24,14 38,28 38,34 54,34 54,56 10,56" fill="${c.fill}" stroke="${c.stroke}" stroke-width="4"/></svg>`,
      );
    }
    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 24"><rect x="4" y="4" width="72" height="16" rx="5" fill="${c.fill}" stroke="${c.stroke}" stroke-width="3"/></svg>`,
    );
  }
  if (key === 'robber') {
    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><path d="M24,66 C24,44 30,36 40,36 C50,36 56,44 56,66 Z" fill="#1e293b" stroke="#0f172a" stroke-width="3"/><circle cx="40" cy="24" r="13" fill="#334155" stroke="#0f172a" stroke-width="3"/></svg>`,
    );
  }
  if (key.startsWith('harbor_')) {
    const kind = key.slice(7);
    const label = kind === 'generic' ? '3:1' : `2:1 ${kind.toUpperCase()}`;
    return svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90"><circle cx="45" cy="45" r="40" fill="#fef3c7" stroke="#78350f" stroke-width="4"/><text x="45" y="52" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="14" fill="#1e293b">${label}</text></svg>`,
    );
  }
  return svgToDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 160"><rect x="4" y="4" width="112" height="152" rx="10" fill="#33251a" stroke="#eab308" stroke-width="4"/><text x="60" y="85" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#f5e9d0">${key}</text></svg>`,
  );
}
