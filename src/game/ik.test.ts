import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RIG_LIMB_LENGTHS,
  solveArmTwoBoneIK,
  solveLegTwoBoneIK,
  stepSpring1D,
} from './ik';

function computeAnkleRelHipFromAngles(hipX: number, kneeX: number): { y: number; z: number } {
  const L1 = RIG_LIMB_LENGTHS.THIGH;
  const L2 = RIG_LIMB_LENGTHS.SHIN;
  // Forward-kinematics in sagittal plane matching Three.js Rx rotation of (0, -1, 0)
  const thighY = -L1 * Math.cos(hipX);
  const thighZ = -L1 * Math.sin(hipX);
  const totalPitch = hipX + kneeX;
  const shinY = -L2 * Math.cos(totalPitch);
  const shinZ = -L2 * Math.sin(totalPitch);
  return { y: thighY + shinY, z: thighZ + shinZ };
}

function computeWristRelShoulderFromAngles(shoulderX: number, elbowX: number): { y: number; z: number } {
  const L1 = RIG_LIMB_LENGTHS.UPPER_ARM;
  const L2 = RIG_LIMB_LENGTHS.FOREARM;
  const uY = -L1 * Math.cos(shoulderX);
  const uZ = -L1 * Math.sin(shoulderX);
  const totalPitch = shoulderX + elbowX;
  const fY = -L2 * Math.cos(totalPitch);
  const fZ = -L2 * Math.sin(totalPitch);
  return { y: uY + fY, z: uZ + fZ };
}

test('solveLegTwoBoneIK solves grounded crouch without NaNs and bends knee anatomically backward', () => {
  const target = { x: 0.04, y: -0.72, z: -0.14 };
  const ik = solveLegTwoBoneIK(target);

  assert.ok(Number.isFinite(ik.hipX));
  assert.ok(Number.isFinite(ik.hipZ));
  assert.ok(Number.isFinite(ik.kneeX));
  assert.ok(Number.isFinite(ik.ankleX));
  assert.ok(ik.kneeX < 0, `Knee must flex backward (<0), got ${ik.kneeX}`);
  assert.ok(Math.abs(ik.hipX + ik.kneeX + ik.ankleX) < 1e-6, 'Ankle stays flat by default');

  const fk = computeAnkleRelHipFromAngles(ik.hipX, ik.kneeX);
  const radialTargetY = -Math.hypot(target.x, target.y);
  assert.ok(Math.abs(fk.y - radialTargetY) < 0.02, `Expected fk.y≈${radialTargetY}, got ${fk.y}`);
  assert.ok(Math.abs(fk.z - target.z) < 0.02, `Expected fk.z≈${target.z}, got ${fk.z}`);
});

test('solveArmTwoBoneIK reaches dribble/shot contact target with positive elbow flexion', () => {
  const target = { x: 0, y: -0.18, z: -0.34 };
  const ik = solveArmTwoBoneIK(target, 1, { elbowFlare: 0.12 });

  assert.ok(Number.isFinite(ik.shoulderX));
  assert.ok(Number.isFinite(ik.shoulderZ));
  assert.ok(Number.isFinite(ik.elbowX));
  assert.ok(ik.elbowX > 0, `Elbow must flex forward/up (>0), got ${ik.elbowX}`);

  const fk = computeWristRelShoulderFromAngles(ik.shoulderX, ik.elbowX);
  assert.ok(Math.abs(fk.y - target.y) < 0.025, `Expected fk.y≈${target.y}, got ${fk.y}`);
  assert.ok(Math.abs(fk.z - target.z) < 0.025, `Expected fk.z≈${target.z}, got ${fk.z}`);
});

test('stepSpring1D settles smoothly toward target without NaN', () => {
  const spring = { value: 0, velocity: 0 };
  for (let i = 0; i < 120; i++) {
    stepSpring1D(spring, 0.5, 110, 14, 1 / 60);
  }
  assert.ok(Math.abs(spring.value - 0.5) < 0.01);
});
