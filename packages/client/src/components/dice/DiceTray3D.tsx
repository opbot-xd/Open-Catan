import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Dices, Swords } from 'lucide-react';
import * as THREE from 'three';
import type { DiceRollInfo } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import {
  buildRiggedMaterials,
  createRoundedDieGeometry,
  findTopFaceIndex,
} from './diceMaterials.js';
import { simulateSeededThrow, type DiceImpactEvent } from './dicePhysics.js';
import { emitDiceSound } from './diceSoundBus.js';

interface DiceTray3DProps {
  canRoll: boolean;
  canPlayKnightPreRoll: boolean;
  hasPendingClaims: boolean;
}

interface PuffParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

export const DiceTray3D: React.FC<DiceTray3DProps> = React.memo(({
  canRoll,
  canPlayKnightPreRoll,
}) => {
  const activeDiceAnim = useGameStore((s) => s.activeDiceAnim);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const markDiceSettled = useGameStore((s) => s.markDiceSettled);
  const uiSettings = useGameStore((s) => s.uiSettings);
  const prefersReducedMotion = useReducedMotion();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    die1: THREE.Mesh;
    die2: THREE.Mesh;
    accentLight: THREE.PointLight;
    puffs: PuffParticle[];
  } | null>(null);

  const lastRollIdRef = useRef<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [flashTone, setFlashTone] = useState<'none' | 'red' | 'seven'>('none');

  // Initialize Three.js canvas once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = 256;
    const height = 146;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    el.replaceChildren();
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 4.65, 2.42);
    camera.lookAt(0, 0.35, 0);

    // 3-point tabletop lighting
    const hemi = new THREE.HemisphereLight(0xfef3c7, 0x163b2a, 0.55);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff0d4, 2.35);
    keyLight.position.set(2.8, 7.5, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.camera.left = -3.4;
    keyLight.shadow.camera.right = 3.4;
    keyLight.shadow.camera.top = 3.4;
    keyLight.shadow.camera.bottom = -3.4;
    keyLight.shadow.bias = -0.001;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.75);
    rimLight.position.set(-3.5, 4.2, -3.5);
    scene.add(rimLight);

    const accentLight = new THREE.PointLight(0xfde047, 0, 8);
    accentLight.position.set(0, 2.6, 0);
    scene.add(accentLight);

    // Shadow-catcher felt plane
    const planeGeo = new THREE.PlaneGeometry(8, 6);
    const planeMat = new THREE.ShadowMaterial({ opacity: 0.52 });
    const shadowPlane = new THREE.Mesh(planeGeo, planeMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    // Beveled dual Catan dice (Ivory + Crimson)
    const geo = createRoundedDieGeometry(1.14, 0.17, 6);
    const die1 = new THREE.Mesh(geo, buildRiggedMaterials(2, 3, 'ivory'));
    const die2 = new THREE.Mesh(geo, buildRiggedMaterials(2, 4, 'crimson'));
    die1.position.set(-0.88, 0.57, 0);
    die2.position.set(0.88, 0.57, 0);
    die1.castShadow = true;
    die1.receiveShadow = true;
    die2.castShadow = true;
    die2.receiveShadow = true;
    scene.add(die1, die2);

    // 14-mesh impact puff pool
    const puffGeo = new THREE.OctahedronGeometry(0.065, 0);
    const puffs: PuffParticle[] = Array.from({ length: 14 }, () => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfef3c7,
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 18 };
    });

    sceneRef.current = { renderer, scene, camera, die1, die2, accentLight, puffs };
    renderer.render(scene, camera);

    return () => {
      geo.dispose();
      planeGeo.dispose();
      planeMat.dispose();
      puffGeo.dispose();
      for (const p of puffs) p.mat.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Lively pre-roll rattle shake while holding
  useEffect(() => {
    if (!holding || !sceneRef.current) return;
    let raf = 0;
    const start = performance.now();
    const tick = () => {
      const ctx = sceneRef.current;
      if (!ctx) return;
      const t = (performance.now() - start) * 0.036;
      ctx.die1.position.set(-0.82 + Math.sin(t) * 0.16, 0.92 + Math.abs(Math.sin(t * 1.4)) * 0.18, Math.cos(t * 1.3) * 0.14);
      ctx.die2.position.set(0.82 + Math.cos(t * 1.15) * 0.16, 0.92 + Math.abs(Math.cos(t * 1.35)) * 0.18, Math.sin(t * 1.45) * 0.14);
      ctx.die1.rotation.set(t * 0.85, t * 0.55, Math.sin(t) * 0.35);
      ctx.die2.rotation.set(-t * 0.75, t * 0.9, Math.cos(t) * 0.35);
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
    const { frames, impacts } = simulateSeededThrow(roll.seed);
    const last = frames[frames.length - 1];

    const top1 = findTopFaceIndex(last.q1);
    const top2 = findTopFaceIndex(last.q2);
    const ctx = sceneRef.current;
    ctx.die1.material = buildRiggedMaterials(top1, roll.d1, 'ivory');
    ctx.die2.material = buildRiggedMaterials(top2, roll.d2, 'crimson');

    for (const p of ctx.puffs) {
      p.life = 0;
      p.mesh.visible = false;
    }

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      ctx.die1.position.set(...last.p1);
      ctx.die1.quaternion.set(...last.q1);
      ctx.die2.position.set(...last.p2);
      ctx.die2.quaternion.set(...last.q2);
      ctx.camera.position.set(0, 4.55, 2.35);
      ctx.camera.lookAt(0, 0.35, 0);
      ctx.accentLight.intensity = 0;
      ctx.renderer.render(ctx.scene, ctx.camera);
      markDiceSettled();
      return;
    }

    const impactsByFrame = new Map<number, DiceImpactEvent[]>();
    for (const imp of impacts) {
      const list = impactsByFrame.get(imp.frame);
      if (list) list.push(imp);
      else impactsByFrame.set(imp.frame, [imp]);
    }

    const spawnPuffs = (imp: DiceImpactEvent) => {
      const count = imp.kind === 'clack' ? 5 : 4;
      let spawned = 0;
      for (let i = 0; i < ctx.puffs.length && spawned < count; i++) {
        const p = ctx.puffs[i];
        if (p.life > 0) continue;
        const angle = (Math.PI * 2 * spawned) / count + Math.random() * 0.6;
        const speed = (0.03 + Math.random() * 0.04) * imp.intensity;
        p.mesh.position.set(imp.x, imp.kind === 'clack' ? 0.52 : 0.08, imp.z);
        p.vx = Math.cos(angle) * speed;
        p.vy = 0.035 + Math.random() * 0.045;
        p.vz = Math.sin(angle) * speed;
        p.maxLife = 18;
        p.life = 18;
        p.mat.color.setHex(imp.kind === 'clack' ? 0xfde047 : 0xfef3c7);
        p.mat.opacity = 0.85 * imp.intensity;
        p.mesh.scale.setScalar(0.8 + imp.intensity * 0.5);
        p.mesh.visible = true;
        spawned++;
      }
    };

    emitDiceSound('throw');
    let frameIdx = 0;
    let raf = 0;
    let kickX = 0;
    let kickY = 0;
    let settleGlow = 0;

    const stepAnim = () => {
      if (!sceneRef.current) return;
      const inPhysics = frameIdx < frames.length;
      const f = frames[Math.min(frameIdx, frames.length - 1)];
      ctx.die1.position.set(...f.p1);
      ctx.die1.quaternion.set(...f.q1);
      ctx.die2.position.set(...f.p2);
      ctx.die2.quaternion.set(...f.q2);

      // Process impacts on this frame
      const frameImpacts = inPhysics ? impactsByFrame.get(frameIdx) : undefined;
      if (frameImpacts) {
        emitDiceSound('bounce');
        for (const imp of frameImpacts) {
          spawnPuffs(imp);
          kickX = (Math.random() - 0.5) * 0.16 * imp.intensity;
          kickY = (Math.random() - 0.5) * 0.08 * imp.intensity;
        }
      }

      // Dynamic camera glide + damped impact kick
      const progress = Math.min(1, frameIdx / Math.max(1, frames.length - 1));
      const baseY = 5.25 - 0.7 * progress;
      const baseZ = 2.85 - 0.5 * progress;
      kickX *= 0.78;
      kickY *= 0.78;
      ctx.camera.position.set(kickX, baseY + kickY, baseZ);
      ctx.camera.lookAt(0, 0.35, 0);

      // Update active impact puff particles
      let activePuffs = 0;
      for (const p of ctx.puffs) {
        if (p.life <= 0) continue;
        activePuffs++;
        p.life--;
        p.mesh.position.x += p.vx;
        p.mesh.position.y += p.vy;
        p.mesh.position.z += p.vz;
        p.vy -= 0.004;
        p.mesh.rotation.x += 0.15;
        p.mesh.rotation.y += 0.12;
        const ratio = p.life / p.maxLife;
        p.mat.opacity = 0.85 * ratio;
        p.mesh.scale.setScalar(0.5 + (1 - ratio) * 0.9);
        if (p.life <= 0) p.mesh.visible = false;
      }

      // Accent point-light flare decay after settle
      if (frameIdx === frames.length - 1) {
        markDiceSettled();
        emitDiceSound('settle');
        if (roll.total === 7) {
          emitDiceSound('seven');
          setFlashTone('seven');
          ctx.accentLight.color.setHex(0xef4444);
          settleGlow = 3.2;
          setTimeout(() => setFlashTone('none'), 1200);
        } else if (roll.total === 6 || roll.total === 8) {
          emitDiceSound('red');
          setFlashTone('red');
          ctx.accentLight.color.setHex(0xfde047);
          settleGlow = 2.6;
          setTimeout(() => setFlashTone('none'), 900);
        }
      }

      if (settleGlow > 0.02) {
        ctx.accentLight.intensity = settleGlow;
        settleGlow *= 0.9;
      } else {
        ctx.accentLight.intensity = 0;
        settleGlow = 0;
      }

      ctx.renderer.render(ctx.scene, ctx.camera);
      frameIdx++;

      if (frameIdx < frames.length || activePuffs > 0 || settleGlow > 0.02) {
        raf = requestAnimationFrame(stepAnim);
      } else {
        ctx.camera.position.set(0, 4.55, 2.35);
        ctx.camera.lookAt(0, 0.35, 0);
        ctx.accentLight.intensity = 0;
        ctx.renderer.render(ctx.scene, ctx.camera);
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

  const calloutTag =
    activeDiceAnim && diceVisualSettled
      ? activeDiceAnim.total === 7
        ? { label: 'ROBBER', bg: '#7f1d1d', border: '#ef4444', fg: '#fecaca' }
        : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
          ? { label: 'HOT', bg: '#9a3412', border: '#f59e0b', fg: '#fef08a' }
          : activeDiceAnim.d1 === activeDiceAnim.d2
            ? { label: 'DOUBLES', bg: 'rgba(21, 128, 61, 0.45)', border: '#22c55e', fg: '#bbf7d0' }
            : null
      : null;

  return (
    <section
      aria-label="Dice tray"
      style={{
        position: 'relative',
        width: '100%',
        flexShrink: 0,
        padding: '10px 11px',
        background: 'rgba(14, 10, 7, 0.45)',
      }}
    >
      <div
        className="felt-panel"
        style={{
          position: 'relative',
          width: '100%',
          padding: 9,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          borderColor:
            flashTone === 'seven'
              ? '#ef4444'
              : flashTone === 'red'
                ? '#f59e0b'
                : undefined,
          boxShadow:
            flashTone === 'seven'
              ? '0 0 22px rgba(239, 68, 68, 0.65)'
              : flashTone === 'red'
                ? '0 0 18px rgba(245, 158, 11, 0.5)'
                : undefined,
        }}
      >
        <div
          ref={containerRef}
          style={{
            width: '100%',
            aspectRatio: '256 / 146',
            borderRadius: 8,
            overflow: 'hidden',
            position: 'relative',
          }}
        />

      <AnimatePresence>
        {activeDiceAnim && diceVisualSettled && (
          <motion.div
            key={activeDiceAnim.rollId}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            {calloutTag && (
              <span
                style={{
                  padding: '2px 6px',
                  borderRadius: 4,
                  background: calloutTag.bg,
                  border: `1px solid ${calloutTag.border}`,
                  color: calloutTag.fg,
                  fontSize: 10,
                  fontWeight: 900,
                  letterSpacing: 0.4,
                }}
              >
                {calloutTag.label}
              </span>
            )}
            <div
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                background:
                  activeDiceAnim.total === 7
                    ? '#991b1b'
                    : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
                      ? '#9a3412'
                      : 'rgba(12, 9, 7, 0.88)',
                border: '1px solid rgba(253, 224, 71, 0.65)',
                fontSize: 12.5,
                fontWeight: 800,
                color: '#fef08a',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <span style={{ color: '#f5e9d0' }}>{activeDiceAnim.d1}</span>
              <span style={{ color: 'var(--text-muted)' }}>+</span>
              <span style={{ color: '#fca5a5' }}>{activeDiceAnim.d2}</span>
              <span style={{ color: 'var(--text-muted)' }}>=</span>
              <strong style={{ color: '#fde047', fontSize: 13.5 }}>{activeDiceAnim.total}</strong>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div style={{ display: 'flex', gap: 6, width: '100%' }}>
        <button
          type="button"
          className={`btn ${canRoll ? 'btn-primary' : ''}`}
          disabled={!canRoll}
          style={{
            flex: 1,
            fontSize: 13,
            padding: '8px 12px',
            boxShadow: canRoll
              ? '0 0 0 1px rgba(253, 224, 71, 0.7), 0 4px 12px rgba(0,0,0,0.45)'
              : undefined,
          }}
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
          <Dices size={15} aria-hidden="true" />
          <span>{canRoll ? (holding ? 'Release to Throw!' : 'Roll Dice') : 'Dice Tray'}</span>
        </button>

        {canPlayKnightPreRoll && (
          <button
            type="button"
            className="btn"
            style={{ fontSize: 12, padding: '6px 10px', borderColor: '#f87171' }}
            onClick={() => wsClient.sendAction({ type: 'playKnight' })}
            title="Play a Knight before rolling"
          >
            <Swords size={13} color="#fca5a5" aria-hidden="true" />
            <span>Knight</span>
          </button>
        )}
      </div>
      </div>
    </section>
  );
});

export default DiceTray3D;
