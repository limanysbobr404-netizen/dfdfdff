import type { Vec3 } from './types';

export const RIG_LIMB_LENGTHS = {
  THIGH: 0.41,
  SHIN: 0.43,
  SOLE_OFFSET: 0.08,
  UPPER_ARM: 0.25,
  FOREARM: 0.235,
  PALM_REACH: 0.085,
} as const;

export interface LegIKResult {
  hipX: number;
  hipZ: number;
  kneeX: number;
  ankleX: number;
  ankleZ: number;
}

export interface ArmIKResult {
  shoulderX: number;
  shoulderZ: number;
  elbowX: number;
}

export interface Spring1DState {
  value: number;
  velocity: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutBack(t: number, overshoot = 1.35): number {
  const x = clamp01(t) - 1;
  return 1 + (overshoot + 1) * x * x * x + overshoot * x * x;
}

export function stepSpring1D(
  state: Spring1DState,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): number {
  const safeDt = Math.min(0.05, Math.max(0.0001, dt));
  const accel = (target - state.value) * stiffness - state.velocity * damping;
  state.velocity += accel * safeDt;
  state.value += state.velocity * safeDt;
  if (!Number.isFinite(state.value) || !Number.isFinite(state.velocity)) {
    state.value = target;
    state.velocity = 0;
  }
  return state.value;
}

/**
 * Planar-3D Two-Bone IK solver for human legs in local rig coordinates.
 * Target ankle offset is specified relative to the hip joint (`dx, dy, dz`),
 * where -Y is down, -Z is forward (facing direction), and +X is player right.
 * Returns Euler angles matching PlayerRig (`hipX > 0` swings thigh forward,
 * `kneeX < 0` flexes shin backward).
 */
export function solveLegTwoBoneIK(
  ankleRelHip: Vec3,
  options: {
    thighLen?: number;
    shinLen?: number;
    footPitchOffset?: number;
  } = {},
): LegIKResult {
  const L1 = options.thighLen ?? RIG_LIMB_LENGTHS.THIGH;
  const L2 = options.shinLen ?? RIG_LIMB_LENGTHS.SHIN;
  const minD = Math.abs(L1 - L2) + 0.04;
  const maxD = L1 + L2 - 0.003;

  const dx = Number.isFinite(ankleRelHip.x) ? ankleRelHip.x : 0;
  const dy = Number.isFinite(ankleRelHip.y) ? ankleRelHip.y : -(L1 + L2);
  const dz = Number.isFinite(ankleRelHip.z) ? ankleRelHip.z : 0;

  // Lateral splay angle around Z axis so leg points toward dx cleanly
  const hipZ = Math.atan2(dx, Math.max(0.08, -dy));
  const radialY = -Math.hypot(dx, Math.min(-0.04, dy));

  const rawDist = Math.hypot(dz, radialY);
  const d = clamp(rawDist, minD, maxD);

  // Direction angle in sagittal plane relative to straight down (0, -1): +angle = forward (-Z)
  const dirAngle = Math.atan2(-dz, -radialY);

  const cosHip = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const cosKnee = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);

  const hipOffset = Math.acos(cosHip);
  const kneeInterior = Math.acos(cosKnee);

  const hipX = dirAngle + hipOffset;
  const kneeX = -(Math.PI - kneeInterior);

  // Keep foot flat on floor by default (compensate hip + knee pitch)
  const ankleX = -(hipX + kneeX) + (options.footPitchOffset ?? 0);
  const ankleZ = -hipZ * 0.65;

  return { hipX, hipZ, kneeX, ankleX, ankleZ };
}

/**
 * Planar-3D Two-Bone IK solver for human arms in local rig coordinates.
 * Target wrist/ball-contact offset is specified relative to shoulder joint (`dx, dy, dz`),
 * where -Y is down, -Z is forward, +X is right.
 * Returns Euler angles matching PlayerRig (`shoulderX > 0` swings arm forward/up,
 * `elbowX > 0` flexes forearm forward/up).
 */
export function solveArmTwoBoneIK(
  wristRelShoulder: Vec3,
  side: -1 | 1,
  options: {
    upperLen?: number;
    foreLen?: number;
    elbowFlare?: number;
  } = {},
): ArmIKResult {
  const L1 = options.upperLen ?? RIG_LIMB_LENGTHS.UPPER_ARM;
  const L2 = options.foreLen ?? RIG_LIMB_LENGTHS.FOREARM;
  const minD = Math.abs(L1 - L2) + 0.03;
  const maxD = L1 + L2 - 0.003;

  const dx = Number.isFinite(wristRelShoulder.x) ? wristRelShoulder.x : 0;
  const dy = Number.isFinite(wristRelShoulder.y) ? wristRelShoulder.y : -(L1 + L2);
  const dz = Number.isFinite(wristRelShoulder.z) ? wristRelShoulder.z : 0;

  const flare = options.elbowFlare ?? 0.14;
  // Lateral shoulder roll (Z) maps arm plane toward dx with natural outward elbow flare
  const baseRoll = Math.atan2(dx, Math.max(0.12, Math.hypot(dy, dz)));
  const shoulderZ = clamp(baseRoll + side * flare, -1.25, 1.25);

  const planarY = -Math.hypot(dx, dy);
  const rawDist = Math.hypot(dz, dy, dx);
  const d = clamp(rawDist, minD, maxD);

  // Sagittal direction angle relative to straight down (0, -1): +angle = forward (-Z)
  const dirAngle = Math.atan2(-dz, -dy);

  const cosShoulder = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const cosElbow = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);

  const shoulderOffset = Math.acos(cosShoulder);
  const elbowInterior = Math.acos(cosElbow);

  // Elbow bends forward/up (+X), so upper arm aims behind direct target ray (-shoulderOffset)
  const shoulderX = dirAngle - shoulderOffset;
  const elbowX = Math.PI - elbowInterior;

  // Guard against degenerate planarY warning (kept clean)
  void planarY;

  return { shoulderX, shoulderZ, elbowX };
}
