import type { BallPhysicsState, CourtSpot, PhysicsStepEvent, ShotResultKind, Vec3 } from './types';

export const COURT_CONSTANTS = {
  GRAVITY: 9.81,
  AIR_DRAG: 0.042,
  BALL_RADIUS: 0.12,
  RIM_Y: 3.05,
  RIM_X: 0,
  RIM_Z: -5.25,
  RIM_RING_RADIUS: 0.244,
  RIM_TUBE_RADIUS: 0.014,
  RIM_COLLIDER_COUNT: 20,
  BACKBOARD_Z: -5.68,
  BACKBOARD_HALF_THICKNESS: 0.025,
  BACKBOARD_HALF_WIDTH: 0.92,
  BACKBOARD_MIN_Y: 2.88,
  BACKBOARD_MAX_Y: 3.96,
  BANK_SQUARE_HALF_W: 0.30,
  BANK_SQUARE_MIN_Y: 3.05,
  BANK_SQUARE_MAX_Y: 3.52,
  FLOOR_Y: 0,
  FLOOR_RESTITUTION: 0.74,
  BACKBOARD_RESTITUTION: 0.62,
  RIM_RESTITUTION: 0.56,
  SUBSTEP_DT: 1 / 240,
} as const;

export const COURT_SPOTS: readonly CourtSpot[] = [
  {
    id: 'free_throw',
    label: 'Штрафная',
    points: 2,
    ballOrigin: { x: 0, y: 1.24, z: -0.70 },
    cameraOffset: { x: 0, y: 0.56, z: 1.85 },
  },
  {
    id: 'left_corner',
    label: 'Левый угол',
    points: 3,
    ballOrigin: { x: -5.35, y: 1.24, z: -3.55 },
    cameraOffset: { x: -1.72, y: 0.58, z: 0.58 },
  },
  {
    id: 'left_wing',
    label: 'Левое крыло',
    points: 3,
    ballOrigin: { x: -4.05, y: 1.24, z: -1.05 },
    cameraOffset: { x: -1.26, y: 0.58, z: 1.32 },
  },
  {
    id: 'right_wing',
    label: 'Правое крыло',
    points: 3,
    ballOrigin: { x: 4.05, y: 1.24, z: -1.05 },
    cameraOffset: { x: 1.26, y: 0.58, z: 1.32 },
  },
  {
    id: 'right_corner',
    label: 'Правый угол',
    points: 3,
    ballOrigin: { x: 5.35, y: 1.24, z: -3.55 },
    cameraOffset: { x: 1.72, y: 0.58, z: 0.58 },
  },
];

interface RimNode {
  x: number;
  y: number;
  z: number;
  r: number;
}

const RIM_NODES: RimNode[] = (() => {
  const nodes: RimNode[] = [];
  const count = COURT_CONSTANTS.RIM_COLLIDER_COUNT;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    nodes.push({
      x: COURT_CONSTANTS.RIM_X + Math.cos(angle) * COURT_CONSTANTS.RIM_RING_RADIUS,
      y: COURT_CONSTANTS.RIM_Y,
      z: COURT_CONSTANTS.RIM_Z + Math.sin(angle) * COURT_CONSTANTS.RIM_RING_RADIUS,
      r: COURT_CONSTANTS.RIM_TUBE_RADIUS,
    });
  }
  // Rim support neck colliders between rim rear and backboard
  nodes.push(
    { x: 0, y: COURT_CONSTANTS.RIM_Y, z: -5.535, r: 0.026 },
    { x: 0, y: COURT_CONSTANTS.RIM_Y, z: -5.595, r: 0.028 },
  );
  return nodes;
})();

export function getRimNodes(): readonly RimNode[] {
  return RIM_NODES;
}

export function createBallState(origin: Vec3): BallPhysicsState {
  return {
    pos: { ...origin },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    active: false,
    settled: false,
    age: 0,
    touchedRim: false,
    touchedBackboard: false,
    touchedBankSquare: false,
    touchedFloor: false,
    enteredTop: false,
    violatedBelow: false,
    scored: false,
    resultEmitted: false,
    isDunkShot: false,
    result: null,
  };
}

export function launchBall(
  state: BallPhysicsState,
  origin: Vec3,
  vel: Vec3,
  spin?: Vec3,
  isDunk = false,
): void {
  state.pos = { ...origin };
  state.vel = { ...vel };
  // Default realistic backspin perpendicular to horizontal shot direction
  if (spin) {
    state.spin = { ...spin };
  } else {
    const hLen = Math.hypot(vel.x, vel.z) || 1;
    // Cross product of up (0,1,0) and dir (vx, 0, vz) gives right vector (-vz, 0, vx)
    // Backspin rotates top of ball backward, which is positive rotation around right vector?
    // Right-hand rule around +X (right when shooting -Z): thumb +X, fingers curl +Y -> +Z (backspin!).
    // Right vector is (-vel.z / hLen, 0, vel.x / hLen). Wait: for vel=(0, y, -1), right=(1, 0, 0).
    // Around +X, positive angular vel moves top (0, +R, 0) toward +Z (backward)! Yes!
    const backspinRate = 12.5;
    state.spin = {
      x: (-vel.z / hLen) * backspinRate,
      y: 0,
      z: (vel.x / hLen) * backspinRate,
    };
  }
  state.active = true;
  state.settled = false;
  state.age = 0;
  state.touchedRim = false;
  state.touchedBackboard = false;
  state.touchedBankSquare = false;
  state.touchedFloor = false;
  state.enteredTop = false;
  state.violatedBelow = false;
  state.scored = false;
  state.resultEmitted = false;
  state.isDunkShot = isDunk;
  state.result = null;
}

function classifyScoreResult(state: BallPhysicsState): ShotResultKind {
  if (state.isDunkShot) {
    return 'dunk';
  }
  if (!state.touchedRim && !state.touchedBackboard) {
    return 'swish';
  }
  if (state.touchedBackboard && (!state.touchedRim || state.touchedBankSquare)) {
    return 'bank';
  }
  return 'rim';
}

function stepSubstep(
  state: BallPhysicsState,
  dt: number,
  events: PhysicsStepEvent[],
): void {
  const {
    GRAVITY,
    AIR_DRAG,
    BALL_RADIUS,
    RIM_X,
    RIM_Y,
    RIM_Z,
    RIM_RING_RADIUS,
    RIM_TUBE_RADIUS,
    BACKBOARD_Z,
    BACKBOARD_HALF_THICKNESS,
    BACKBOARD_HALF_WIDTH,
    BACKBOARD_MIN_Y,
    BACKBOARD_MAX_Y,
    BANK_SQUARE_HALF_W,
    BANK_SQUARE_MIN_Y,
    BANK_SQUARE_MAX_Y,
    FLOOR_Y,
    FLOOR_RESTITUTION,
    BACKBOARD_RESTITUTION,
    RIM_RESTITUTION,
  } = COURT_CONSTANTS;

  const prevY = state.pos.y;
  const prevZ = state.pos.z;

  // Apply gravity & air drag
  state.vel.y -= GRAVITY * dt;
  const dragFactor = Math.max(0, 1 - AIR_DRAG * dt);
  state.vel.x *= dragFactor;
  state.vel.y *= dragFactor;
  state.vel.z *= dragFactor;

  // Subtle Magnus lift from backspin when airborne
  if (!state.touchedFloor && !state.touchedRim) {
    // spin x vel gives lift vector; slight upward/stabilizing lift proportional to backspin
    const magnusCoeff = 0.0028;
    const liftY = (state.spin.x * -state.vel.z + state.spin.z * state.vel.x) * magnusCoeff;
    state.vel.y += Math.max(-0.6, Math.min(0.9, liftY)) * dt;
  }

  // Integrate position
  state.pos.x += state.vel.x * dt;
  state.pos.y += state.vel.y * dt;
  state.pos.z += state.vel.z * dt;

  // 1. Floor collision
  if (state.pos.y - BALL_RADIUS <= FLOOR_Y) {
    state.pos.y = FLOOR_Y + BALL_RADIUS;
    const impactSpeed = Math.abs(state.vel.y);
    if (impactSpeed > 0.35) {
      state.vel.y = impactSpeed * FLOOR_RESTITUTION;
      state.touchedFloor = true;
      // Spin-floor friction coupling
      const vxSpin = state.spin.z * BALL_RADIUS;
      const vzSpin = -state.spin.x * BALL_RADIUS;
      state.vel.x = state.vel.x * 0.86 + vxSpin * 0.14;
      state.vel.z = state.vel.z * 0.86 + vzSpin * 0.14;
      // Update spin to match rolling partly
      state.spin.x = -state.vel.z / BALL_RADIUS * 0.65;
      state.spin.z = state.vel.x / BALL_RADIUS * 0.65;
      if (impactSpeed > 0.8) {
        events.push({
          type: 'floor',
          pos: { x: state.pos.x, y: FLOOR_Y, z: state.pos.z },
          impactSpeed,
        });
      }
    } else {
      state.vel.y = 0;
      state.touchedFloor = true;
      // Rolling friction
      const rollDecay = Math.max(0, 1 - 1.55 * dt);
      state.vel.x *= rollDecay;
      state.vel.z *= rollDecay;
      state.spin.x = -state.vel.z / BALL_RADIUS;
      state.spin.z = state.vel.x / BALL_RADIUS;
      if (Math.hypot(state.vel.x, state.vel.z) < 0.06) {
        state.vel.x = 0;
        state.vel.z = 0;
        state.spin.x = 0;
        state.spin.z = 0;
        state.settled = true;
      }
    }

    if (!state.scored && !state.resultEmitted) {
      state.resultEmitted = true;
      state.result = 'miss';
    }
  }

  // 2. Backboard collision (box at z = BACKBOARD_Z)
  const bbFrontZ = BACKBOARD_Z + BACKBOARD_HALF_THICKNESS;
  const bbBackZ = BACKBOARD_Z - BACKBOARD_HALF_THICKNESS;
  if (
    state.pos.x >= -BACKBOARD_HALF_WIDTH - BALL_RADIUS &&
    state.pos.x <= BACKBOARD_HALF_WIDTH + BALL_RADIUS &&
    state.pos.y >= BACKBOARD_MIN_Y - BALL_RADIUS &&
    state.pos.y <= BACKBOARD_MAX_Y + BALL_RADIUS &&
    state.pos.z >= bbBackZ - BALL_RADIUS &&
    state.pos.z <= bbFrontZ + BALL_RADIUS
  ) {
    // Clamp closest point on backboard AABB
    const cx = Math.max(-BACKBOARD_HALF_WIDTH, Math.min(BACKBOARD_HALF_WIDTH, state.pos.x));
    const cy = Math.max(BACKBOARD_MIN_Y, Math.min(BACKBOARD_MAX_Y, state.pos.y));
    const cz = Math.max(bbBackZ, Math.min(bbFrontZ, state.pos.z));

    const dx = state.pos.x - cx;
    const dy = state.pos.y - cy;
    const dz = state.pos.z - cz;
    const distSq = dx * dx + dy * dy + dz * dz;

    if (distSq < BALL_RADIUS * BALL_RADIUS) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let dist = Math.sqrt(distSq);

      if (dist > 1e-6) {
        nx = dx / dist;
        ny = dy / dist;
        nz = dz / dist;
      } else {
        // Inside box fallback: push out along front or back face
        nz = prevZ >= BACKBOARD_Z ? 1 : -1;
        dist = 0;
      }

      const penetration = BALL_RADIUS - dist;
      state.pos.x += nx * penetration;
      state.pos.y += ny * penetration;
      state.pos.z += nz * penetration;

      const vn = state.vel.x * nx + state.vel.y * ny + state.vel.z * nz;
      if (vn < 0) {
        const impactSpeed = -vn;
        state.vel.x -= (1 + BACKBOARD_RESTITUTION) * vn * nx;
        state.vel.y -= (1 + BACKBOARD_RESTITUTION) * vn * ny;
        state.vel.z -= (1 + BACKBOARD_RESTITUTION) * vn * nz;

        // Backspin contact friction on backboard front face (softens bank shots downward!)
        if (nz > 0.7) {
          // Tangential surface velocity due to spin at contact point (0, 0, -R)
          // v_surface = omega x r_contact: r = (0,0,-R)
          // v_surf_x = omega.y * (-R) - omega.z * 0
          // v_surf_y = omega.z * 0 - omega.x * (-R) = +omega.x * R
          // Wait: if omega.x > 0 (backspin moving top toward +Z), back of ball (-Z) moves UP (+Y).
          // Pushing UP on the glass pushes the ball DOWN (-Y)!
          const spinPushY = -state.spin.x * BALL_RADIUS * 0.22;
          state.vel.y += spinPushY;
          state.vel.x *= 0.90;
          state.spin.x *= 0.45;
        }

        state.touchedBackboard = true;
        if (
          nz > 0.5 &&
          Math.abs(state.pos.x) <= BANK_SQUARE_HALF_W + 0.06 &&
          state.pos.y >= BANK_SQUARE_MIN_Y - 0.05 &&
          state.pos.y <= BANK_SQUARE_MAX_Y + 0.06
        ) {
          state.touchedBankSquare = true;
        }

        if (impactSpeed > 0.5) {
          events.push({
            type: 'backboard',
            pos: { x: cx, y: cy, z: cz },
            impactSpeed,
          });
        }
      }
    }
  }

  // 3. Rim ring + support neck colliders
  // Broad-phase check around hoop
  const dHoopX = state.pos.x - RIM_X;
  const dHoopY = state.pos.y - RIM_Y;
  const dHoopZ = state.pos.z - RIM_Z;
  if (dHoopX * dHoopX + dHoopY * dHoopY + dHoopZ * dHoopZ < 0.75 * 0.75) {
    let maxRimImpact = 0;
    let rimHitPos: Vec3 | null = null;

    for (let i = 0; i < RIM_NODES.length; i++) {
      const node = RIM_NODES[i];
      const dx = state.pos.x - node.x;
      const dy = state.pos.y - node.y;
      const dz = state.pos.z - node.z;
      const minDist = BALL_RADIUS + node.r;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < minDist * minDist && distSq > 1e-10) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        const pen = minDist - dist;

        state.pos.x += nx * pen;
        state.pos.y += ny * pen;
        state.pos.z += nz * pen;

        const vn = state.vel.x * nx + state.vel.y * ny + state.vel.z * nz;
        if (vn < 0) {
          const impact = -vn;
          state.vel.x -= (1 + RIM_RESTITUTION) * vn * nx;
          state.vel.y -= (1 + RIM_RESTITUTION) * vn * ny;
          state.vel.z -= (1 + RIM_RESTITUTION) * vn * nz;
          // Tangential damping on rim
          state.vel.x *= 0.96;
          state.vel.z *= 0.96;
          state.spin.x *= 0.75;
          state.spin.z *= 0.75;
          state.touchedRim = true;
          if (impact > maxRimImpact) {
            maxRimImpact = impact;
            rimHitPos = { x: node.x, y: node.y, z: node.z };
          }
        }
      }
    }

    if (maxRimImpact > 0.45 && rimHitPos) {
      events.push({
        type: 'rim',
        pos: rimHitPos,
        impactSpeed: maxRimImpact,
      });
    }
  }

  // 4. Hoop scoring plane detector (strict top-down!)
  if (!state.scored && !state.touchedFloor) {
    const radialDistXZ = Math.hypot(state.pos.x - RIM_X, state.pos.z - RIM_Z);
    const innerClearance = RIM_RING_RADIUS - RIM_TUBE_RADIUS - 0.025; // ~0.205m

    // Detect if ball flew upward from beneath the hoop (illegal upward entry)
    if (
      prevY < RIM_Y - 0.08 &&
      state.pos.y >= RIM_Y - 0.08 &&
      state.vel.y > 0.1 &&
      radialDistXZ < innerClearance
    ) {
      state.violatedBelow = true;
      state.enteredTop = false;
    }

    // Clear below-violation only if ball rises cleanly above hoop without scoring
    if (state.violatedBelow && state.pos.y > RIM_Y + 0.45) {
      state.violatedBelow = false;
    }

    // Detect clean top entry at RIM_Y + 0.02
    if (
      !state.violatedBelow &&
      prevY >= RIM_Y + 0.02 &&
      state.pos.y < RIM_Y + 0.02 &&
      state.vel.y < -0.15 &&
      radialDistXZ < innerClearance
    ) {
      state.enteredTop = true;
    }

    // Cancel top-entry if ball bounces back above rim or outside cylinder
    if (state.enteredTop && (state.pos.y > RIM_Y + 0.14 || radialDistXZ > innerClearance + 0.04)) {
      state.enteredTop = false;
    }

    // Confirm score when center passes down through RIM_Y - 0.075 inside rim cylinder
    if (
      state.enteredTop &&
      !state.violatedBelow &&
      prevY >= RIM_Y - 0.075 &&
      state.pos.y < RIM_Y - 0.075 &&
      state.vel.y < -0.15 &&
      radialDistXZ < innerClearance
    ) {
      state.scored = true;
      state.resultEmitted = true;
      const result = classifyScoreResult(state);
      state.result = result;
      // Gentle net deceleration when dropping through the nylon mesh
      state.vel.x *= 0.58;
      state.vel.z *= 0.58;
      state.vel.y *= 0.82;
      events.push({
        type: 'score',
        pos: { x: RIM_X, y: RIM_Y - 0.12, z: RIM_Z },
        impactSpeed: Math.abs(state.vel.y),
        shotResult: result,
      });
    }
  }
}

export function stepBallPhysics(
  state: BallPhysicsState,
  dt: number,
): PhysicsStepEvent[] {
  const events: PhysicsStepEvent[] = [];
  if (!state.active || state.settled) {
    return events;
  }

  const clampedDt = Math.min(dt, 0.05);
  state.age += clampedDt;

  const subStep = COURT_CONSTANTS.SUBSTEP_DT;
  let remaining = clampedDt;
  let guard = 0;

  while (remaining > 1e-6 && guard < 16) {
    const step = Math.min(subStep, remaining);
    stepSubstep(state, step, events);
    remaining -= step;
    guard++;
  }

  return events;
}

/**
 * Computes an ideal launch velocity to hit a target point in `flightTime` seconds,
 * matching the exact air drag and backspin integration of `stepBallPhysics`.
 */
export function solveLaunchVelocityForTarget(
  origin: Vec3,
  target: Vec3,
  flightTime: number,
): Vec3 {
  const t = Math.max(0.55, flightTime);
  const g = COURT_CONSTANTS.GRAVITY;

  let vx = (target.x - origin.x) / t;
  let vy = (target.y - origin.y + 0.5 * g * t * t) / t;
  let vz = (target.z - origin.z) / t;

  // 3 lightweight shooting-method correction passes against the real integrator (no colliders)
  const sim = createBallState(origin);
  const stepDt = 1 / 60;
  const steps = Math.max(1, Math.round(t / stepDt));
  const actualTime = steps * stepDt;

  for (let iter = 0; iter < 3; iter++) {
    launchBall(sim, origin, { x: vx, y: vy, z: vz });
    for (let s = 0; s < steps; s++) {
      // Integrate air physics only (ignore rim/backboard during target solve)
      const sub = COURT_CONSTANTS.SUBSTEP_DT;
      let rem = stepDt;
      while (rem > 1e-6) {
        const dt = Math.min(sub, rem);
        sim.vel.y -= g * dt;
        const drag = Math.max(0, 1 - COURT_CONSTANTS.AIR_DRAG * dt);
        sim.vel.x *= drag;
        sim.vel.y *= drag;
        sim.vel.z *= drag;
        const magnusCoeff = 0.0028;
        const liftY = (sim.spin.x * -sim.vel.z + sim.spin.z * sim.vel.x) * magnusCoeff;
        sim.vel.y += Math.max(-0.6, Math.min(0.9, liftY)) * dt;
        sim.pos.x += sim.vel.x * dt;
        sim.pos.y += sim.vel.y * dt;
        sim.pos.z += sim.vel.z * dt;
        rem -= dt;
      }
    }
    const errX = target.x - sim.pos.x;
    const errY = target.y - sim.pos.y;
    const errZ = target.z - sim.pos.z;
    vx += errX / actualTime;
    vy += errY / actualTime;
    vz += errZ / actualTime;
  }

  return { x: vx, y: vy, z: vz };
}

export interface SwipeInput {
  /** Horizontal drag normalized by viewport width (-0.5..0.5, right is +) */
  dxNorm: number;
  /** Upward drag normalized by viewport height (upward swipe > 0) */
  upNorm: number;
  /** Swipe duration in seconds */
  durationSec: number;
}

export interface SwipeAimPlan {
  target: Vec3;
  flightTime: number;
  powerScale: number;
  isFadeaway: boolean;
}

export function computeSwipeAimPlan(origin: Vec3, swipe: SwipeInput): SwipeAimPlan {
  const rimX = COURT_CONSTANTS.RIM_X;
  const rimY = COURT_CONSTANTS.RIM_Y;
  const rimZ = COURT_CONSTANTS.RIM_Z;

  const toRimX = rimX - origin.x;
  const toRimZ = rimZ - origin.z;
  const horizDist = Math.hypot(toRimX, toRimZ) || 1;

  // Ideal flight time scales gently with shot distance so 3-pointers have natural hang time
  const baseFlightTime = 1.06 + (horizDist - 4.5) * 0.055;

  // Combine distance swiped and swipe speed for intuitive thumb feel
  const speedNorm = swipe.upNorm / Math.max(0.08, Math.min(0.45, swipe.durationSec));
  const rawMetric = swipe.upNorm * 0.68 + Math.min(1.8, speedNorm) * 0.07;
  const idealMetric = 0.274;
  let powerOffset = (rawMetric - idealMetric) * 0.85;

  if (Math.abs(powerOffset) < 0.045) {
    powerOffset *= 0.48;
  }

  const powerScale = Math.max(0.76, Math.min(1.28, 1 + powerOffset));

  let lateralInput = swipe.dxNorm;
  if (Math.abs(lateralInput) < 0.025) {
    lateralInput *= 0.45;
  }
  const yawAngle = Math.max(-0.42, Math.min(0.42, lateralInput * 0.72));

  const dirX = toRimX / horizDist;
  const dirZ = toRimZ / horizDist;
  const cosA = Math.cos(yawAngle);
  const sinA = Math.sin(yawAngle);
  const aimedDirX = dirX * cosA - dirZ * sinA;
  const aimedDirZ = dirX * sinA + dirZ * cosA;

  const aimedDist = horizDist * powerScale;
  const target: Vec3 = {
    x: origin.x + aimedDirX * aimedDist,
    y: rimY,
    z: origin.z + aimedDirZ * aimedDist,
  };

  const flightTime = baseFlightTime * (0.94 + 0.06 * powerScale);
  // Deep high-arc or long-range three-pointer with strong pull triggers fadeaway style
  const isFadeaway = horizDist > 5.4 && swipe.upNorm > 0.34;
  return { target, flightTime, powerScale, isFadeaway };
}

/**
 * Calibrated phone-first swipe-to-velocity solver.
 * A natural upward thumb flick (~0.275 of viewport height) produces a crisp 48-degree
 * swish arc directly into the hoop from any of the 5 court spots.
 */
export function computeSwipeLaunchVelocity(
  origin: Vec3,
  swipe: SwipeInput,
): Vec3 {
  const plan = computeSwipeAimPlan(origin, swipe);
  return solveLaunchVelocityForTarget(origin, plan.target, plan.flightTime);
}

/**
 * Simulates a lightweight preview trajectory for the dotted aiming arc.
 */
export function predictTrajectory(
  origin: Vec3,
  vel: Vec3,
  steps = 22,
  stepDt = 0.045,
): Vec3[] {
  const sim = createBallState(origin);
  launchBall(sim, origin, vel);
  const points: Vec3[] = [];
  for (let i = 0; i < steps; i++) {
    stepBallPhysics(sim, stepDt);
    points.push({ ...sim.pos });
    if (sim.touchedRim || sim.touchedBackboard || sim.pos.y <= COURT_CONSTANTS.BALL_RADIUS + 0.02) {
      break;
    }
  }
  return points;
}
