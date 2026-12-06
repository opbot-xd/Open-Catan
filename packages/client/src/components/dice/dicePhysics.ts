import * as CANNON from 'cannon-es';
import { createRng } from '@catan/shared';

export interface SimFrame {
  p1: [number, number, number];
  q1: [number, number, number, number];
  p2: [number, number, number];
  q2: [number, number, number, number];
}

export function simulateSeededThrow(seed: string): { frames: SimFrame[]; bounceFrames: number[] } {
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
