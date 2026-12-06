import * as CANNON from 'cannon-es';
import { createRng } from '@catan/shared';

export interface SimFrame {
  p1: [number, number, number];
  q1: [number, number, number, number];
  p2: [number, number, number];
  q2: [number, number, number, number];
}

export interface DiceImpactEvent {
  frame: number;
  x: number;
  z: number;
  intensity: number;
  kind: 'floor' | 'clack';
}

export function simulateSeededThrow(seed: string): {
  frames: SimFrame[];
  impacts: DiceImpactEvent[];
} {
  const rng = createRng(seed);
  const world = new CANNON.World();
  world.gravity.set(0, -26, 0);

  const diceMat = new CANNON.Material('dice');
  const wallMat = new CANNON.Material('wall');
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, {
      friction: 0.42,
      restitution: 0.52,
    }),
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, diceMat, {
      friction: 0.28,
      restitution: 0.65,
    }),
  );

  // Floor
  const floor = new CANNON.Body({ mass: 0, material: wallMat });
  floor.addShape(new CANNON.Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);

  // 4 invisible tray walls keeping settled dice cleanly inside camera view
  const addWall = (x: number, z: number, ry: number) => {
    const b = new CANNON.Body({ mass: 0, material: wallMat });
    b.addShape(new CANNON.Plane());
    b.position.set(x, 0, z);
    b.quaternion.setFromEuler(0, ry, 0);
    world.addBody(b);
  };
  addWall(-2.35, 0, Math.PI / 2);
  addWall(2.35, 0, -Math.PI / 2);
  addWall(0, -1.32, 0);
  addWall(0, 1.32, Math.PI);

  const half = 0.57;
  const makeDie = (startX: number, startZ: number, biasVx: number, biasVz: number) => {
    const b = new CANNON.Body({
      mass: 1,
      material: diceMat,
      shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
      linearDamping: 0.22,
      angularDamping: 0.24,
    });
    b.position.set(startX, 2.6 + rng() * 0.65, startZ);
    b.velocity.set(
      6.2 + rng() * 3.4 + biasVx,
      -1.5 - rng() * 2.0,
      (rng() - 0.5) * 4.8 + biasVz,
    );
    b.angularVelocity.set(
      (rng() >= 0.5 ? 1 : -1) * (18 + rng() * 14),
      (rng() >= 0.5 ? 1 : -1) * (18 + rng() * 14),
      (rng() >= 0.5 ? 1 : -1) * (18 + rng() * 14),
    );
    b.quaternion.setFromEuler(rng() * 6, rng() * 6, rng() * 6);
    world.addBody(b);
    return b;
  };

  // Sweeping diagonal bank-shot throw from the left-back side
  const b1 = makeDie(-1.95, -0.7 + rng() * 0.45, 0.4, 1.2);
  const b2 = makeDie(-1.35, 0.1 + rng() * 0.45, -0.2, -1.0);

  const frames: SimFrame[] = [];
  const impacts: DiceImpactEvent[] = [];
  let prevVy1 = b1.velocity.y;
  let prevVy2 = b2.velocity.y;
  let prevRelSpeed = b1.velocity.distanceTo(b2.velocity);
  let lastClackFrame = -10;

  for (let step = 0; step < 115; step++) {
    world.step(1 / 60);
    frames.push({
      p1: [b1.position.x, b1.position.y, b1.position.z],
      q1: [b1.quaternion.x, b1.quaternion.y, b1.quaternion.z, b1.quaternion.w],
      p2: [b2.position.x, b2.position.y, b2.position.z],
      q2: [b2.quaternion.x, b2.quaternion.y, b2.quaternion.z, b2.quaternion.w],
    });

    if (prevVy1 < -1.2 && b1.velocity.y > 0.25) {
      impacts.push({
        frame: step,
        x: b1.position.x,
        z: b1.position.z,
        intensity: Math.max(0.3, Math.min(1, Math.abs(prevVy1) / 9)),
        kind: 'floor',
      });
    }
    if (prevVy2 < -1.2 && b2.velocity.y > 0.25) {
      impacts.push({
        frame: step,
        x: b2.position.x,
        z: b2.position.z,
        intensity: Math.max(0.3, Math.min(1, Math.abs(prevVy2) / 9)),
        kind: 'floor',
      });
    }

    const dist = b1.position.distanceTo(b2.position);
    const relSpeed = b1.velocity.distanceTo(b2.velocity);
    if (dist < 1.24 && Math.abs(relSpeed - prevRelSpeed) > 1.6 && step - lastClackFrame >= 4) {
      lastClackFrame = step;
      impacts.push({
        frame: step,
        x: (b1.position.x + b2.position.x) / 2,
        z: (b1.position.z + b2.position.z) / 2,
        intensity: Math.max(0.35, Math.min(1, Math.abs(relSpeed - prevRelSpeed) / 7)),
        kind: 'clack',
      });
    }

    prevVy1 = b1.velocity.y;
    prevVy2 = b2.velocity.y;
    prevRelSpeed = relSpeed;

    const speed =
      b1.velocity.lengthSquared() +
      b2.velocity.lengthSquared() +
      b1.angularVelocity.lengthSquared() +
      b2.angularVelocity.lengthSquared();
    if (step > 45 && speed < 0.015) break;
  }

  return { frames, impacts };
}
