import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Dices, Swords } from 'lucide-react';
import * as THREE from 'three';
import type { DiceRollInfo } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { buildRiggedMaterials, findTopFaceIndex } from './diceMaterials.js';
import { simulateSeededThrow } from './dicePhysics.js';
import { emitDiceSound } from './diceSoundBus.js';

interface DiceTray3DProps {
  canRoll: boolean;
  canEndTurn: boolean;
  canPassSbp: boolean;
  canPlayKnightPreRoll: boolean;
}

export const DiceTray3D: React.FC<DiceTray3DProps> = React.memo(({
  canRoll,
  canEndTurn,
  canPassSbp,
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
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    el.replaceChildren();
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
    <section
      className="wood-panel dice-tray-section"
      aria-label="Dice tray"
      style={{
        width: '100%',
        flexShrink: 0,
        padding: 8,
        pointerEvents: 'auto',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.52)',
      }}
    >
      <div
        className="felt-panel"
        style={{
          position: 'relative',
          width: '100%',
          padding: 7,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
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
          style={{
            width: '100%',
            aspectRatio: '224 / 126',
            borderRadius: 8,
            overflow: 'hidden',
            position: 'relative',
          }}
        />

      {activeDiceAnim && diceVisualSettled && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            padding: '2px 8px',
            borderRadius: 6,
            background:
              activeDiceAnim.total === 7
                ? '#991b1b'
                : activeDiceAnim.total === 6 || activeDiceAnim.total === 8
                  ? '#b91c1c'
                  : 'rgba(12, 9, 7, 0.85)',
            border: '1px solid rgba(253, 224, 71, 0.6)',
            fontSize: 15,
            fontWeight: 800,
            color: '#fef08a',
          }}
        >
          {activeDiceAnim.d1} + {activeDiceAnim.d2} = {activeDiceAnim.total}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, width: '100%' }}>
        {canEndTurn ? (
          <button
            type="button"
            className="btn btn-success"
            style={{
              flex: 1,
              fontSize: 14.5,
              padding: '7px 10px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
            }}
            onClick={() => wsClient.sendAction({ type: 'endTurn' })}
            title="Shortcut: Space"
          >
            <span>End Turn</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        ) : canPassSbp ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{
              flex: 1,
              fontSize: 14.5,
              padding: '7px 10px',
              boxShadow: '0 0 0 1px rgba(253, 224, 71, 0.7), 0 4px 12px rgba(0,0,0,0.45)',
            }}
            onClick={() => wsClient.sendAction({ type: 'passSbp' })}
            title="Shortcut: Space"
          >
            <span>Pass SBP</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className={`btn ${canRoll ? 'btn-primary' : ''}`}
            disabled={!canRoll}
            style={{
              flex: 1,
              fontSize: 14.5,
              padding: '7px 10px',
              boxShadow: canRoll ? '0 0 0 1px rgba(253, 224, 71, 0.7), 0 4px 12px rgba(0,0,0,0.45)' : undefined,
            }}
            onPointerDown={() => {
              if (canRoll && uiSettings.holdToShakeDice) setHolding(true);
            }}
            onPointerUp={() => {
              if (holding) triggerRoll();
            }}
            onPointerCancel={() => {
              if (holding) setHolding(false);
            }}
            onPointerLeave={() => {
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
        )}

        {canPlayKnightPreRoll && (
          <button
            type="button"
            className="btn"
            style={{ fontSize: 14, padding: '6px 10px', borderColor: '#f87171' }}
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
