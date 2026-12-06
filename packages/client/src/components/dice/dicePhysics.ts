import * as CANNON from 'cannon-es';
import { createRng } from '@catan/shared';

export interface SimFrame {
  p1: [number, number, number];
  q1: [number, number, number, number];
  p2: [number, number, number];
  q2: [number, number, number, number];
}

const LOCAL_AXES = [
  new CANNON.Vec3(1, 0, 0),
  new CANNON.Vec3(-1, 0, 0),
  new CANNON.Vec3(0, 1, 0),
  new CANNON.Vec3(0, -1, 0),
  new CANNON.Vec3(0, 0, 1),
  new CANNON.Vec3(0, 0, -1),
];

function findClosestUpAxis(q: CANNON.Quaternion): { worldAxis: CANNON.Vec3; dotY: number } {
  let bestAxis = new CANNON.Vec3(0, 1, 0);
  let bestDot = -Infinity;
  const tmp = new CANNON.Vec3();
  for (const axis of LOCAL_AXES) {
    q.vmult(axis, tmp);
    if (tmp.y > bestDot) {
      bestDot = tmp.y;
      bestAxis = tmp.clone();
    }
  }
  return { worldAxis: bestAxis, dotY: bestDot };
}

function snapFlatOrientation(q: CANNON.Quaternion): [number, number, number, number] {
  const { worldAxis } = findClosestUpAxis(q);
  const up = new CANNON.Vec3(0, 1, 0);
  const align = new CANNON.Quaternion();
  align.setFromVectors(worldAxis, up);
  const snapped = align.mult(q);
  snapped.normalize();
  return [snapped.x, snapped.y, snapped.z, snapped.w];
}

export function simulateSeededThrow(seed: string): { frames: SimFrame[]; bounceFrames: number[] } {
  const rng = createRng(seed);
  const world = new CANNON.World();
  world.gravity.set(0, -30, 0);

  const diceMat = new CANNON.Material('dice');
  const floorMat = new CANNON.Material('floor');
  const wallMat = new CANNON.Material('wall');
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, floorMat, {
      friction: 0.35,
      restitution: 0.42,
    }),
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, wallMat, {
      friction: 0.0,
      restitution: 0.55,
    }),
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(diceMat, diceMat, {
      friction: 0.15,
      restitution: 0.45,
    }),
  );

  // Floor
  const floor = new CANNON.Body({ mass: 0, material: floorMat });
  floor.addShape(new CANNON.Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);

  // 4 invisible frictionless tray walls sized to stay inside the overhead camera frustum
  const addWall = (x: number, z: number, ry: number) => {
    const b = new CANNON.Body({ mass: 0, material: wallMat });
    b.addShape(new CANNON.Plane());
    b.position.set(x, 0, z);
    b.quaternion.setFromEuler(0, ry, 0);
    world.addBody(b);
  };
  addWall(-2.25, 0, Math.PI / 2);
  addWall(2.25, 0, -Math.PI / 2);
  addWall(0, -1.35, 0);
  addWall(0, 1.35, Math.PI);

  const half = 0.56;
  const makeDie = (startX: number, startZ: number) => {
    const b = new CANNON.Body({
      mass: 1,
      material: diceMat,
      shape: new CANNON.Box(new CANNON.Vec3(half, half, half)),
      linearDamping: 0.14,
      angularDamping: 0.16,
    });
    b.position.set(startX, 1.65 + rng() * 0.3, startZ);
    b.velocity.set((rng() - 0.5) * 6.0, -1.5 - rng() * 2, (rng() - 0.5) * 4.0);
    b.angularVelocity.set(
      (rng() - 0.5) * 20,
      (rng() - 0.5) * 20,
      (rng() - 0.5) * 20,
    );
    b.quaternion.setFromEuler(rng() * 6, rng() * 6, rng() * 6);
    world.addBody(b);
    return b;
  };

  const b1 = makeDie(-0.88, (rng() - 0.5) * 0.4);
  const b2 = makeDie(0.88, (rng() - 0.5) * 0.4);

  const isFlat = (b: CANNON.Body) =>
    Math.abs(b.position.y - half) < 0.04 && findClosestUpAxis(b.quaternion).dotY > 0.992;

  const frames: SimFrame[] = [];
  const bounceFrames: number[] = [];
  let prevVy1 = 0;
  let prevVy2 = 0;

  for (let step = 0; step < 150; step++) {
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

    if (step > 40 && step % 8 === 0) {
      for (const b of [b1, b2]) {
        const bSpeed = b.velocity.lengthSquared() + b.angularVelocity.lengthSquared();
        if (bSpeed < 0.4 && !isFlat(b)) {
          b.velocity.x += b.position.x > 0 ? -1.4 : 1.4;
          b.velocity.z += b.position.z > 0 ? -1.0 : 1.0;
          b.angularVelocity.x += (rng() - 0.5) * 4 + 2;
          b.angularVelocity.z += (rng() - 0.5) * 4 - 2;
        }
      }
    }

    const speed =
      b1.velocity.lengthSquared() +
      b2.velocity.lengthSquared() +
      b1.angularVelocity.lengthSquared() +
      b2.angularVelocity.lengthSquared();
    if (step > 36 && speed < 0.04 && isFlat(b1) && isFlat(b2)) break;
  }

  // Guarantee the final frame sits completely flat on the tray floor
  if (!isFlat(b1) || !isFlat(b2)) {
    const p1: [number, number, number] = [b1.position.x, half, b1.position.z];
    const p2: [number, number, number] = [b2.position.x, half, b2.position.z];
    const dx = p2[0] - p1[0];
    const dz = p2[2] - p1[2];
    const minSep = half * 2.15;
    if (Math.hypot(dx, dz) < minSep) {
      const sign = dx >= 0 ? 1 : -1;
      const midX = (p1[0] + p2[0]) / 2;
      p1[0] = Math.max(-1.68, Math.min(1.68 - minSep, midX - sign * (minSep / 2)));
      p2[0] = Math.min(1.68, Math.max(-1.68 + minSep, midX + sign * (minSep / 2)));
    }
    frames.push({
      p1,
      q1: isFlat(b1)
        ? [b1.quaternion.x, b1.quaternion.y, b1.quaternion.z, b1.quaternion.w]
        : snapFlatOrientation(b1.quaternion),
      p2,
      q2: isFlat(b2)
        ? [b2.quaternion.x, b2.quaternion.y, b2.quaternion.z, b2.quaternion.w]
        : snapFlatOrientation(b2.quaternion),
    });
  }

  return { frames, bounceFrames };
}
