import React, { useEffect, useRef, useState } from 'react';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { createRng, type DiceRollInfo } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { emitDiceSound } from './diceSoundBus.js';

interface SimFrame {
  p1: [number, number, number];
  q1: [number, number, number, number];
  p2: [number, number, number];
  q2: [number, number, number, number];
}

const faceTextureCache = new Map<number, THREE.CanvasTexture>();
const faceMaterialCache = new Map<number, THREE.MeshStandardMaterial>();

function getDieFaceTexture(val: number): THREE.CanvasTexture {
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

  const pips: Record<number, Array<[number, number]>> = {
    1: [[64, 64]],
    2: [[36, 36], [92, 92]],
    3: [[36, 36], [64, 64], [92, 92]],
    4: [[36, 36], [92, 36], [36, 92], [92, 92]],
    5: [[36, 36], [92, 36], [64, 64], [36, 92], [92, 92]],
    6: [[36, 32], [92, 32], [36, 64], [92, 64], [36, 96], [92, 96]],
  };

  ctx.fillStyle = val === 1 ? '#b91c1c' : '#1c1917';
  for (const [cx, cy] of pips[val] ?? []) {
    ctx.beginPath();
    ctx.arc(cx, cy, val === 1 ? 14 : 11, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  faceTextureCache.set(val, tex);
  return tex;
}

// Three.js BoxGeometry material index order: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const LOCAL_FACE_NORMALS: THREE.Vector3[] = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
];

function findTopFaceIndex(qArr: [number, number, number, number]): number {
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

function getDieFaceMaterial(val: number): THREE.MeshStandardMaterial {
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

function buildRiggedMaterials(topFaceIdx: number, targetValue: number): THREE.MeshStandardMaterial[] {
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

function simulateSeededThrow(seed: string): { frames: SimFrame[]; bounceFrames: number[] } {
  const rng = createRng(seed);
  const world = new CANNON.World();
  world.gravity.set(0, -24, 0);

  const diceMat = new CANNON.Material('dice');
  const wallMat = new CANNON.Material('wall');
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, {
      friction: 0.45,
      restitution: 0.5,
    }),
  );

  // Floor
  const floor = new CANNON.Body({ mass: 0, material: wallMat });
  floor.addShape(new CANNON.Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);

  // 4 invisible tray walls
  const addWall = (x: number, z: number, ry: number) => {
    const b = new CANNON.Body({ mass: 0, material: wallMat });
    b.addShape(new CANNON.Plane());
    b.position.set(x, 0, z);
    b.quaternion.setFromEuler(0, ry, 0);
    world.addBody(b);
  };
  addWall(-2.45, 0, Math.PI / 2);
  addWall(2.45, 0, -Math.PI / 2);
  addWall(0, -1.55, 0);
  addWall(0, 1.55, Math.PI);

  const half = 0.56;
  const makeDie = (startX: number, startZ: number) => {
    const b = new CANNON.Body({
      mass: 1,
      material: diceMat,
      shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
      linearDamping: 0.25,
      angularDamping: 0.28,
    });
    b.position.set(startX, 2.2 + rng() * 0.5, startZ);
    b.velocity.set((rng() - 0.5) * 7, -1 - rng() * 2, (rng() - 0.5) * 5);
    b.angularVelocity.set(
      (rng() - 0.5) * 22,
      (rng() - 0.5) * 22,
      (rng() - 0.5) * 22,
    );
    b.quaternion.setFromEuler(rng() * 6, rng() * 6, rng() * 6);
    world.addBody(b);
    return b;
  };

  const b1 = makeDie(-0.85, (rng() - 0.5) * 0.6);
  const b2 = makeDie(0.85, (rng() - 0.5) * 0.6);

  const frames: SimFrame[] = [];
  const bounceFrames: number[] = [];
  let prevVy1 = 0;
  let prevVy2 = 0;

  for (let step = 0; step < 96; step++) {
    world.step(1 / 60);
    frames.push({
      p1: [b1.position.x, b1.position.y, b1.position.z],
      q1: [b1.quaternion.x, b1.quaternion.y, b1.quaternion.z, b1.quaternion.w],
      p2: [b2.position.x, b2.position.y, b2.position.z],
      q2: [b2.quaternion.x, b2.quaternion.y, b2.quaternion.z, b2.quaternion.w],
    });
    if ((prevVy1 < -1.5 && b1.velocity.y > 0.3) || (prevVy2 < -1.5 && b2.velocity.y > 0.3)) {
      bounceFrames.push(step);
    }
    prevVy1 = b1.velocity.y;
    prevVy2 = b2.velocity.y;

    const speed =
      b1.velocity.lengthSquared() +
      b2.velocity.lengthSquared() +
      b1.angularVelocity.lengthSquared() +
      b2.angularVelocity.lengthSquared();
    if (step > 42 && speed < 0.02) break;
  }

  return { frames, bounceFrames };
}

interface DiceTray3DProps {
  canRoll: boolean;
  canPlayKnightPreRoll: boolean;
  hasPendingClaims: boolean;
}

export const DiceTray3D: React.FC<DiceTray3DProps> = React.memo(({
  canRoll,
  canPlayKnightPreRoll,
}) => {
  const activeDiceAnim = useGameStore((s) => s.activeDiceAnim);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const markDiceSettled = useGameStore((s) => s.markDiceSettled);
  const uiSettings = useGameStore((s) => s.uiSettings);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    die1: THREE.Mesh;
    die2: THREE.Mesh;
  } | null>(null);

  const lastRollIdRef = useRef<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [flashTone, setFlashTone] = useState<'none' | 'red' | 'seven'>('none');

  // Initialize Three.js canvas once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = 224;
    const height = 126;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 4.9, 2.55);
    camera.lookAt(0, 0.35, 0);

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dir = new THREE.DirectionalLight(0xfff1d6, 1.1);
    dir.position.set(3, 8, 4);
    scene.add(dir);

    const geo = new THREE.BoxGeometry(1.12, 1.12, 1.12);
    const die1 = new THREE.Mesh(geo, buildRiggedMaterials(2, 3));
    const die2 = new THREE.Mesh(geo, buildRiggedMaterials(2, 4));
    die1.position.set(-0.88, 0.56, 0);
    die2.position.set(0.88, 0.56, 0);
    scene.add(die1, die2);

    sceneRef.current = { renderer, scene, camera, die1, die2 };
    renderer.render(scene, camera);

    return () => {
      geo.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Pre-roll hold jiggle
  useEffect(() => {
    if (!holding || !sceneRef.current) return;
    let raf = 0;
    const start = performance.now();
    const tick = () => {
      const ctx = sceneRef.current;
      if (!ctx) return;
      const t = (performance.now() - start) * 0.03;
      ctx.die1.position.set(-0.75 + Math.sin(t) * 0.12, 0.65, Math.cos(t * 1.3) * 0.1);
      ctx.die2.position.set(0.75 + Math.cos(t * 1.1) * 0.12, 0.65, Math.sin(t * 1.4) * 0.1);
      ctx.die1.rotation.set(t * 0.6, t * 0.4, 0);
      ctx.die2.rotation.set(-t * 0.5, t * 0.7, 0);
      ctx.renderer.render(ctx.scene, ctx.camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [holding]);

  // Play seeded rigged-physics animation on new roll
  useEffect(() => {
    if (!activeDiceAnim || !sceneRef.current) return;
    if (lastRollIdRef.current === activeDiceAnim.rollId) return;
    lastRollIdRef.current = activeDiceAnim.rollId;

    const roll: DiceRollInfo = activeDiceAnim;
    const { frames, bounceFrames } = simulateSeededThrow(roll.seed);
    const last = frames[frames.length - 1];

    const top1 = findTopFaceIndex(last.q1);
    const top2 = findTopFaceIndex(last.q2);
    const ctx = sceneRef.current;
    ctx.die1.material = buildRiggedMaterials(top1, roll.d1);
    ctx.die2.material = buildRiggedMaterials(top2, roll.d2);

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      ctx.die1.position.set(...last.p1);
      ctx.die1.quaternion.set(...last.q1);
      ctx.die2.position.set(...last.p2);
      ctx.die2.quaternion.set(...last.q2);
      ctx.renderer.render(ctx.scene, ctx.camera);
      markDiceSettled();
      return;
    }

    emitDiceSound('throw');
    let frameIdx = 0;
    let raf = 0;
    const bounceSet = new Set(bounceFrames);

    const stepAnim = () => {
      if (!sceneRef.current) return;
      const f = frames[Math.min(frameIdx, frames.length - 1)];
      ctx.die1.position.set(...f.p1);
      ctx.die1.quaternion.set(...f.q1);
      ctx.die2.position.set(...f.p2);
      ctx.die2.quaternion.set(...f.q2);

      // Subtle camera micro-shake on bounce
      if (bounceSet.has(frameIdx)) {
        emitDiceSound('bounce');
        ctx.camera.position.x = (Math.random() - 0.5) * 0.14;
      } else {
        ctx.camera.position.x *= 0.8;
      }

      ctx.renderer.render(ctx.scene, ctx.camera);
      frameIdx++;

      if (frameIdx < frames.length) {
        raf = requestAnimationFrame(stepAnim);
      } else {
        ctx.camera.position.x = 0;
        ctx.renderer.render(ctx.scene, ctx.camera);
        markDiceSettled();
        emitDiceSound('settle');
        if (roll.total === 7) {
          emitDiceSound('seven');
          setFlashTone('seven');
          setTimeout(() => setFlashTone('none'), 1200);
        } else if (roll.total === 6 || roll.total === 8) {
          emitDiceSound('red');
          setFlashTone('red');
          setTimeout(() => setFlashTone('none'), 900);
        }
      }
    };
    raf = requestAnimationFrame(stepAnim);
    return () => cancelAnimationFrame(raf);
  }, [activeDiceAnim, markDiceSettled]);

  const triggerRoll = () => {
    setHolding(false);
    if (canRoll) {
      wsClient.sendAction({ type: 'rollDice' });
    }
  };

  return (
    <div
      className="felt-panel"
      style={{
        position: 'absolute',
        left: 12,
        bottom: 12,
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        zIndex: 25,
        borderColor:
          flashTone === 'seven'
            ? '#ef4444'
            : flashTone === 'red'
              ? '#f97316'
              : undefined,
        boxShadow:
          flashTone === 'seven'
            ? '0 0 24px rgba(239, 68, 68, 0.7)'
            : flashTone === 'red'
              ? '0 0 20px rgba(249, 115, 22, 0.55)'
              : undefined,
      }}
    >
      <div
        ref={containerRef}
        style={{ width: 224, height: 126, borderRadius: 8, overflow: 'hidden', position: 'relative' }}
      />

      {activeDiceAnim && diceVisualSettled && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            padding: '2px 8px',
            borderRadius: 999,
            background:
              activeDiceAnim.total === 7
                ? '#991b1b'
                : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
                  ? '#b91c1c'
                  : 'rgba(12, 9, 7, 0.85)',
            border: '1px solid rgba(253, 224, 71, 0.6)',
            fontSize: 13,
            fontWeight: 800,
            color: '#fef08a',
          }}
        >
          {activeDiceAnim.d1} + {activeDiceAnim.d2} = {activeDiceAnim.total}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, width: '100%' }}>
        <button
          className={`btn btn-primary ${canRoll ? 'pulse-glow' : ''}`}
          disabled={!canRoll}
          style={{ flex: 1, fontSize: 13, padding: '8px 12px' }}
          onMouseDown={() => {
            if (canRoll && uiSettings.holdToShakeDice) setHolding(true);
          }}
          onMouseUp={() => {
            if (holding) triggerRoll();
          }}
          onMouseLeave={() => {
            if (holding) setHolding(false);
          }}
          onClick={() => {
            if (!uiSettings.holdToShakeDice) triggerRoll();
          }}
          title="Shortcut: Space"
        >
          {canRoll ? (holding ? 'Release to Throw!' : '🎲 Roll Dice') : 'Dice Tray'}
        </button>

        {canPlayKnightPreRoll && (
          <button
            className="btn"
            style={{ fontSize: 12, padding: '6px 10px', borderColor: '#f87171' }}
            onClick={() => wsClient.sendAction({ type: 'playKnight' })}
            title="Play a Knight before rolling"
          >
            ⚔️ Knight
          </button>
        )}
      </div>
    </div>
  );
});

export default DiceTray3D;
