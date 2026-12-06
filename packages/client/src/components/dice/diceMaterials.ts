import * as THREE from 'three';

export type DieTheme = 'ivory' | 'crimson';

const faceTextureCache = new Map<string, THREE.CanvasTexture>();
const bumpTextureCache = new Map<number, THREE.CanvasTexture>();
const faceMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

// Three.js BoxGeometry material index order: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const LOCAL_FACE_NORMALS: THREE.Vector3[] = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

const PIP_LAYOUTS: Record<number, Array<[number, number]>> = {
  1: [[128, 128]],
  2: [
    [72, 72],
    [184, 184],
  ],
  3: [
    [72, 72],
    [128, 128],
    [184, 184],
  ],
  4: [
    [72, 72],
    [184, 72],
    [72, 184],
    [184, 184],
  ],
  5: [
    [72, 72],
    [184, 72],
    [128, 128],
    [72, 184],
    [184, 184],
  ],
  6: [
    [72, 64],
    [184, 64],
    [72, 128],
    [184, 128],
    [72, 192],
    [184, 192],
  ],
};

export function createRoundedDieGeometry(
  size = 1.14,
  radius = 0.17,
  segments = 6,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(size, size, size, segments, segments, segments);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const inner = size / 2 - radius;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);

    const cx = Math.max(-inner, Math.min(inner, vx));
    const cy = Math.max(-inner, Math.min(inner, vy));
    const cz = Math.max(-inner, Math.min(inner, vz));

    const dx = vx - cx;
    const dy = vy - cy;
    const dz = vz - cz;
    const len = Math.hypot(dx, dy, dz);

    if (len > 0) {
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;
      pos.setXYZ(i, cx + nx * radius, cy + ny * radius, cz + nz * radius);
      norm.setXYZ(i, nx, ny, nz);
    }
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

export function getDieFaceTexture(val: number, theme: DieTheme = 'ivory'): THREE.CanvasTexture {
  const key = `${theme}:${val}`;
  const cached = faceTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(128, 118, 22, 128, 128, 180);
  if (theme === 'ivory') {
    grad.addColorStop(0, '#fbf5e8');
    grad.addColorStop(0.7, '#efe2c7');
    grad.addColorStop(1, '#d7c5a3');
  } else {
    grad.addColorStop(0, '#c82323');
    grad.addColorStop(0.72, '#991b1b');
    grad.addColorStop(1, '#5e0f0f');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle recessed bevel rim
  ctx.strokeStyle = theme === 'ivory' ? 'rgba(138, 110, 68, 0.35)' : 'rgba(42, 8, 8, 0.45)';
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, 232, 232);

  const pips = PIP_LAYOUTS[val] ?? [];
  const pipRadius = val === 1 ? 26 : 21;

  for (const [cx, cy] of pips) {
    // Upper shadow inside carved dimple
    ctx.beginPath();
    ctx.arc(cx, cy - 2, pipRadius + 2, 0, Math.PI * 2);
    ctx.fillStyle = theme === 'ivory' ? 'rgba(0, 0, 0, 0.25)' : 'rgba(20, 4, 4, 0.5)';
    ctx.fill();

    // Lower rim highlight
    ctx.beginPath();
    ctx.arc(cx, cy + 2, pipRadius + 1, 0, Math.PI * 2);
    ctx.fillStyle = theme === 'ivory' ? 'rgba(255, 255, 255, 0.65)' : 'rgba(254, 243, 199, 0.28)';
    ctx.fill();

    // Main carved pip
    ctx.beginPath();
    ctx.arc(cx, cy, pipRadius, 0, Math.PI * 2);
    if (theme === 'ivory') {
      ctx.fillStyle = val === 1 ? '#b91c1c' : '#1c130b';
    } else {
      ctx.fillStyle = '#fef3c7';
    }
    ctx.fill();

    // Fine gold ring around crimson 1-pip on ivory die
    if (theme === 'ivory' && val === 1) {
      ctx.beginPath();
      ctx.arc(cx, cy, pipRadius + 1, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(212, 168, 92, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  faceTextureCache.set(key, tex);
  return tex;
}

export function getDieFaceBumpTexture(val: number): THREE.CanvasTexture {
  const cached = bumpTextureCache.get(val);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Base face height
  ctx.fillStyle = '#e5e5e5';
  ctx.fillRect(0, 0, 256, 256);

  // Soft beveled border falloff
  ctx.strokeStyle = '#9e9e9e';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, 242, 242);

  // Recessed circular dimples for each pip
  const pips = PIP_LAYOUTS[val] ?? [];
  const pipRadius = val === 1 ? 27 : 22;
  for (const [cx, cy] of pips) {
    const dimple = ctx.createRadialGradient(cx, cy, 3, cx, cy, pipRadius + 3);
    dimple.addColorStop(0, '#181818');
    dimple.addColorStop(0.75, '#424242');
    dimple.addColorStop(1, '#e5e5e5');
    ctx.fillStyle = dimple;
    ctx.beginPath();
    ctx.arc(cx, cy, pipRadius + 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  bumpTextureCache.set(val, tex);
  return tex;
}

export function findTopFaceIndex(qArr: [number, number, number, number]): number {
  const q = new THREE.Quaternion(qArr[0], qArr[1], qArr[2], qArr[3]);
  let bestIdx = 2;
  let bestY = -Infinity;
  for (let i = 0; i < 6; i++) {
    const worldN = LOCAL_FACE_NORMALS[i].clone().applyQuaternion(q);
    if (worldN.y > bestY) {
      bestY = worldN.y;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function getDieFaceMaterial(
  val: number,
  theme: DieTheme = 'ivory',
): THREE.MeshStandardMaterial {
  const key = `${theme}:${val}`;
  const cached = faceMaterialCache.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshStandardMaterial({
    map: getDieFaceTexture(val, theme),
    bumpMap: getDieFaceBumpTexture(val),
    bumpScale: 0.045,
    roughness: 0.24,
    metalness: 0.08,
  });
  faceMaterialCache.set(key, mat);
  return mat;
}

export function buildRiggedMaterials(
  topFaceIdx: number,
  targetValue: number,
  theme: DieTheme = 'ivory',
): THREE.MeshStandardMaterial[] {
  const oppIdx = topFaceIdx ^ 1;
  const remainingVals = [1, 2, 3, 4, 5, 6].filter(
    (v) => v !== targetValue && v !== 7 - targetValue,
  );
  const vals = new Array<number>(6);
  vals[topFaceIdx] = targetValue;
  vals[oppIdx] = 7 - targetValue;
  let ri = 0;
  for (let i = 0; i < 6; i++) {
    if (i === topFaceIdx || i === oppIdx) continue;
    vals[i] = remainingVals[ri++];
  }
  return vals.map((v) => getDieFaceMaterial(v, theme));
}
