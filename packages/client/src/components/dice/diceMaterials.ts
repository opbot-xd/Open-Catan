import * as THREE from 'three';

const faceTextureCache = new Map<number, THREE.CanvasTexture>();
const faceMaterialCache = new Map<number, THREE.MeshStandardMaterial>();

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
  1: [[64, 64]],
  2: [[36, 36], [92, 92]],
  3: [[36, 36], [64, 64], [92, 92]],
  4: [[36, 36], [92, 36], [36, 92], [92, 92]],
  5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
  6: [[36, 32], [92, 32], [36, 64], [92, 64], [36, 96], [92, 96]],
};

export function getDieFaceTexture(val: number): THREE.CanvasTexture {
  const cached = faceTextureCache.get(val);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#faf4e6';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#c8b48e';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 120, 120);

  ctx.fillStyle = val === 1 ? '#b91c1c' : '#1c1917';
  for (const [cx, cy] of PIP_LAYOUTS[val] ?? []) {
    ctx.beginPath();
    ctx.arc(cx, cy, val === 1 ? 14 : 11, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  faceTextureCache.set(val, tex);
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

export function getDieFaceMaterial(val: number): THREE.MeshStandardMaterial {
  const cached = faceMaterialCache.get(val);
  if (cached) return cached;
  const mat = new THREE.MeshStandardMaterial({
    map: getDieFaceTexture(val),
    roughness: 0.35,
    metalness: 0.05,
  });
  faceMaterialCache.set(val, mat);
  return mat;
}

export function buildRiggedMaterials(
  topFaceIdx: number,
  targetValue: number,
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
  return vals.map((v) => getDieFaceMaterial(v));
}
