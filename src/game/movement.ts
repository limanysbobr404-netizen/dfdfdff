import { COURT_CONSTANTS } from './physics';
import type { ActionButtonKind, FintKind, Vec3 } from './types';

export const COURT_MOVE_BOUNDS = {
  MIN_X: -7.05,
  MAX_X: 7.05,
  MIN_Z: -6.55,
  MAX_Z: 6.95,
  STANCHION_X: 0,
  STANCHION_Z: -6.32,
  STANCHION_RADIUS: 0.44, // pole pad half-width + player shoulder radius
  THREE_POINT_RADIUS: 5.15,
  THREE_POINT_CORNER_X: 4.95,
  THREE_POINT_ARC_JOIN_Z: -5.25 + Math.sqrt(5.15 * 5.15 - 4.95 * 4.95), // ≈ -3.84m
} as const;

export const MOVEMENT_SPEEDS = {
  WALK: 2.35,
  JOG: 4.55,
  SPRINT: 6.85,
  OFF_BALL_BONUS: 1.08,
} as const;

export interface MovementState {
  pos: Vec3;
  velX: number;
  velZ: number;
  speed: number;
  facingYaw: number;
  stamina: number; // 0..1
  staminaExhausted: boolean;
  isSprinting: boolean;
  isHardCut: boolean;
  hardCutTimer: number;
  moveTier: 'idle' | 'walk' | 'jog' | 'sprint';
}

export function createMovementState(initialPos: Vec3): MovementState {
  const toRimX = COURT_CONSTANTS.RIM_X - initialPos.x;
  const toRimZ = COURT_CONSTANTS.RIM_Z - initialPos.z;
  return {
    pos: { x: initialPos.x, y: 0, z: initialPos.z },
    velX: 0,
    velZ: 0,
    speed: 0,
    facingYaw: Math.atan2(-toRimX, -toRimZ),
    stamina: 1,
    staminaExhausted: false,
    isSprinting: false,
    isHardCut: false,
    hardCutTimer: 0,
    moveTier: 'idle',
  };
}

/**
 * Resolves half-court playable boundaries and circular collision against the
 * hoop stanchion/baseplate so the player slides cleanly without snagging.
 */
export function resolveCourtCollisions(pos: Vec3): Vec3 {
  let x = Math.max(COURT_MOVE_BOUNDS.MIN_X, Math.min(COURT_MOVE_BOUNDS.MAX_X, pos.x));
  let z = Math.max(COURT_MOVE_BOUNDS.MIN_Z, Math.min(COURT_MOVE_BOUNDS.MAX_Z, pos.z));

  // Circular push-out from hoop stanchion
  const dx = x - COURT_MOVE_BOUNDS.STANCHION_X;
  const dz = z - COURT_MOVE_BOUNDS.STANCHION_Z;
  const distSq = dx * dx + dz * dz;
  const minR = COURT_MOVE_BOUNDS.STANCHION_RADIUS;

  if (distSq < minR * minR) {
    if (distSq > 1e-6) {
      const dist = Math.sqrt(distSq);
      x = COURT_MOVE_BOUNDS.STANCHION_X + (dx / dist) * minR;
      z = COURT_MOVE_BOUNDS.STANCHION_Z + (dz / dist) * minR;
    } else {
      z = COURT_MOVE_BOUNDS.STANCHION_Z + minR;
    }
    // Re-clamp outer court bounds after stanchion pushout
    x = Math.max(COURT_MOVE_BOUNDS.MIN_X, Math.min(COURT_MOVE_BOUNDS.MAX_X, x));
    z = Math.max(COURT_MOVE_BOUNDS.MIN_Z, Math.min(COURT_MOVE_BOUNDS.MAX_Z, z));
  }

  return { x, y: pos.y, z };
}

/**
 * Returns 2 or 3 points based on the player's real world (x, z) court position
 * relative to the painted 3-point arc and corner baselines.
 */
export function getShotZonePoints(x: number, z: number): 2 | 3 {
  if (z <= COURT_MOVE_BOUNDS.THREE_POINT_ARC_JOIN_Z) {
    return Math.abs(x) >= COURT_MOVE_BOUNDS.THREE_POINT_CORNER_X ? 3 : 2;
  }
  const dist = Math.hypot(x - COURT_CONSTANTS.RIM_X, z - COURT_CONSTANTS.RIM_Z);
  return dist >= COURT_MOVE_BOUNDS.THREE_POINT_RADIUS ? 3 : 2;
}

/**
 * Determines whether the primary shoot button transforms into LAYUP or DUNK
 * based on drive proximity to the basket, approach alignment, and sprint state.
 */
export function getContextualActionKind(
  pos: Vec3,
  velX: number,
  velZ: number,
  isSprinting: boolean,
  stamina: number,
  hasBall: boolean,
): ActionButtonKind {
  if (!hasBall) return 'shoot';

  const toRimX = COURT_CONSTANTS.RIM_X - pos.x;
  const toRimZ = COURT_CONSTANTS.RIM_Z - pos.z;
  const dist = Math.hypot(toRimX, toRimZ);
  const speed = Math.hypot(velX, velZ);

  // Must be in front of or near the hoop within driving range (not too deep behind backboard)
  if (dist > 3.25 || dist < 0.35 || pos.z < COURT_CONSTANTS.BACKBOARD_Z + 0.15) {
    return 'shoot';
  }

  if (speed < 1.8) {
    return 'shoot';
  }

  const moveDotRim = (velX * toRimX + velZ * toRimZ) / (speed * dist);
  if (moveDotRim < 0.32) {
    return 'shoot';
  }

  if (isSprinting && stamina > 0.1 && speed >= 4.2 && dist <= 3.15) {
    return 'dunk';
  }
  if (speed >= 2.15 && dist <= 2.95) {
    return 'layup';
  }
  return 'shoot';
}

/**
 * Selects the contextual fint move from current locomotion direction and sprint state.
 */
export function selectContextualFint(
  pos: Vec3,
  worldMoveX: number,
  worldMoveZ: number,
  isSprinting: boolean,
): FintKind {
  const moveMag = Math.hypot(worldMoveX, worldMoveZ);
  if (moveMag < 0.25) {
    return 'crossover';
  }

  const toRimX = COURT_CONSTANTS.RIM_X - pos.x;
  const toRimZ = COURT_CONSTANTS.RIM_Z - pos.z;
  const rimDist = Math.hypot(toRimX, toRimZ) || 1;
  const dirToRimX = toRimX / rimDist;
  const dirToRimZ = toRimZ / rimDist;

  const moveDirX = worldMoveX / moveMag;
  const moveDirZ = worldMoveZ / moveMag;
  const dotRim = moveDirX * dirToRimX + moveDirZ * dirToRimZ;

  // Moving backward away from the hoop -> Step-Back onto arc
  if (dotRim < -0.42) {
    return 'step_back';
  }
  // Sprinting forward/angulated -> Spin Move 360
  if (isSprinting && dotRim >= -0.1) {
    return 'spin_move';
  }
  // Pure lateral move -> Behind-The-Back speed burst
  if (Math.abs(dotRim) <= 0.28) {
    return 'behind_the_back';
  }
  // Diagonal attack drive -> Between-The-Legs rhythm cross
  if (dotRim > 0.28 && dotRim < 0.85) {
    return 'between_the_legs';
  }
  return 'crossover';
}

/**
 * Converts virtual stick / WASD axes into world-space XZ motion aligned to the camera's
 * horizontal forward vector (`stickY > 0` moves forward toward the hoop view).
 */
export function stickToWorldDirection(
  stickX: number,
  stickY: number,
  camForwardX: number,
  camForwardZ: number,
): { x: number; z: number; magnitude: number } {
  const rawMag = Math.hypot(stickX, stickY);
  if (rawMag < 1e-4) {
    return { x: 0, z: 0, magnitude: 0 };
  }
  const mag = Math.min(1, rawMag);
  const nx = stickX / rawMag;
  const ny = stickY / rawMag;

  const fLen = Math.hypot(camForwardX, camForwardZ) || 1;
  const fx = camForwardX / fLen;
  const fz = camForwardZ / fLen;
  // Right vector = forward × up = (-fz, 0, fx)
  const rx = -fz;
  const rz = fx;

  return {
    x: (fx * ny + rx * nx) * mag,
    z: (fz * ny + rz * nx) * mag,
    magnitude: mag,
  };
}

export interface StepMovementParams {
  dt: number;
  stickX: number;
  stickY: number;
  sprintHeld: boolean;
  camForwardX: number;
  camForwardZ: number;
  hasBall: boolean;
  lockedInAction: boolean;
}

export interface StepMovementEvents {
  startedHardCut: boolean;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function stepMovement(
  state: MovementState,
  params: StepMovementParams,
): StepMovementEvents {
  const dt = Math.min(0.05, Math.max(0.0001, params.dt));
  const events: StepMovementEvents = { startedHardCut: false };

  if (state.hardCutTimer > 0) {
    state.hardCutTimer = Math.max(0, state.hardCutTimer - dt);
    if (state.hardCutTimer === 0) state.isHardCut = false;
  }

  if (params.lockedInAction) {
    // Decay velocity smoothly when locked in jump/fint animation
    const decay = Math.exp(-12 * dt);
    state.velX *= decay;
    state.velZ *= decay;
    state.speed = Math.hypot(state.velX, state.velZ);
    state.isSprinting = false;
    return events;
  }

  const worldDir = stickToWorldDirection(
    params.stickX,
    params.stickY,
    params.camForwardX,
    params.camForwardZ,
  );
  const mag = worldDir.magnitude;

  // Stamina recovery hysteresis so exhausted bar recovers cleanly before re-sprinting
  if (state.staminaExhausted && state.stamina >= 0.22) {
    state.staminaExhausted = false;
  }

  const wantsSprint = params.sprintHeld && mag > 0.25 && !state.staminaExhausted && state.stamina > 0.02;
  state.isSprinting = wantsSprint;

  let targetSpeed = 0;
  let tier: MovementState['moveTier'] = 'idle';

  if (mag >= 0.05) {
    if (wantsSprint) {
      targetSpeed = MOVEMENT_SPEEDS.SPRINT * (0.75 + 0.25 * mag);
      tier = 'sprint';
    } else if (mag < 0.45) {
      // Walk curve
      const walkT = (mag - 0.05) / 0.40;
      targetSpeed = MOVEMENT_SPEEDS.WALK * (0.45 + 0.55 * walkT);
      tier = 'walk';
    } else {
      // Jog curve
      const jogT = (mag - 0.45) / 0.55;
      targetSpeed =
        MOVEMENT_SPEEDS.WALK + (MOVEMENT_SPEEDS.JOG - MOVEMENT_SPEEDS.WALK) * jogT;
      tier = 'jog';
    }
    if (!params.hasBall) {
      targetSpeed *= MOVEMENT_SPEEDS.OFF_BALL_BONUS;
    }
  }
  state.moveTier = tier;

  // Stamina drain / recovery
  if (wantsSprint) {
    state.stamina = Math.max(0, state.stamina - 0.25 * dt);
    if (state.stamina <= 0.01) {
      state.stamina = 0;
      state.staminaExhausted = true;
      state.isSprinting = false;
    }
  } else if (tier === 'idle' || tier === 'walk') {
    state.stamina = Math.min(1, state.stamina + 0.36 * dt);
  } else {
    state.stamina = Math.min(1, state.stamina + 0.16 * dt);
  }

  const targetVx = mag >= 0.05 ? (worldDir.x / mag) * targetSpeed : 0;
  const targetVz = mag >= 0.05 ? (worldDir.z / mag) * targetSpeed : 0;

  // Detect sharp >120° direction reversal while moving briskly -> HARD_CUT!
  const prevSpeed = Math.hypot(state.velX, state.velZ);
  if (prevSpeed > 3.1 && mag > 0.45) {
    const dot =
      (state.velX * worldDir.x + state.velZ * worldDir.z) / (prevSpeed * mag);
    if (dot < -0.38 && state.hardCutTimer <= 0) {
      state.isHardCut = true;
      state.hardCutTimer = 0.22;
      events.startedHardCut = true;
    }
  }

  const accelLambda = mag >= 0.05 ? (state.isHardCut ? 7.5 : 12.5) : 14.0;
  const blend = 1 - Math.exp(-accelLambda * dt);
  state.velX += (targetVx - state.velX) * blend;
  state.velZ += (targetVz - state.velZ) * blend;
  state.speed = Math.hypot(state.velX, state.velZ);

  if (state.speed < 0.03 && mag < 0.05) {
    state.velX = 0;
    state.velZ = 0;
    state.speed = 0;
  }

  const nextPos: Vec3 = {
    x: state.pos.x + state.velX * dt,
    y: 0,
    z: state.pos.z + state.velZ * dt,
  };
  const resolved = resolveCourtCollisions(nextPos);
  state.pos.x = resolved.x;
  state.pos.z = resolved.z;

  // Smooth facing: align toward travel when jogging/sprinting, square up toward rim when idle/slow
  const toRimX = COURT_CONSTANTS.RIM_X - state.pos.x;
  const toRimZ = COURT_CONSTANTS.RIM_Z - state.pos.z;
  const rimYaw = Math.atan2(-toRimX, -toRimZ);

  if (state.speed > 0.75) {
    const moveYaw = Math.atan2(-state.velX, -state.velZ);
    const turnSpeed = state.isSprinting ? 14 : 11;
    state.facingYaw = lerpAngle(state.facingYaw, moveYaw, 1 - Math.exp(-turnSpeed * dt));
  } else {
    state.facingYaw = lerpAngle(state.facingYaw, rimYaw, 1 - Math.exp(-9 * dt));
  }

  return events;
}
