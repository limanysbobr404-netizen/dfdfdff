import { MOVEMENT_SPEEDS, getShotZonePoints, resolveCourtCollisions } from './movement';
import { COURT_CONSTANTS } from './physics';
import type { ShotMeterEval } from './shotMeter';
import type {
  ContestLevel,
  DifficultyLevel,
  FintKind,
  PlayerAnimState,
  Vec3,
} from './types';

export interface DifficultyTuning {
  reactionDelaySec: number;
  speedMultiplier: number;
  guardGapMeters: number;
  pumpFakeBiteProb: number;
  stealIntervalSec: number;
  stealReachSuccessProb: number;
  ankleBrokenSusceptibility: number;
  cpuShotGreenProb: number;
  cpuShotAggression: number;
}

export const DIFFICULTY_TUNING: Record<DifficultyLevel, DifficultyTuning> = {
  rookie: {
    reactionDelaySec: 0.26,
    speedMultiplier: 0.78,
    guardGapMeters: 1.72,
    pumpFakeBiteProb: 0.62,
    stealIntervalSec: 3.9,
    stealReachSuccessProb: 0.25,
    ankleBrokenSusceptibility: 1.0,
    cpuShotGreenProb: 0.34,
    cpuShotAggression: 0.65,
  },
  street: {
    reactionDelaySec: 0.17,
    speedMultiplier: 0.93,
    guardGapMeters: 1.46,
    pumpFakeBiteProb: 0.42,
    stealIntervalSec: 2.7,
    stealReachSuccessProb: 0.44,
    ankleBrokenSusceptibility: 0.86,
    cpuShotGreenProb: 0.54,
    cpuShotAggression: 0.85,
  },
  pro: {
    reactionDelaySec: 0.12,
    speedMultiplier: 1.04,
    guardGapMeters: 1.28,
    pumpFakeBiteProb: 0.24,
    stealIntervalSec: 1.9,
    stealReachSuccessProb: 0.62,
    ankleBrokenSusceptibility: 0.70,
    cpuShotGreenProb: 0.74,
    cpuShotAggression: 1.0,
  },
};

export interface ShotContestResult {
  level: ContestLevel;
  /** 0 = completely open, 1 = completely smothered */
  contestFactor: number;
  /** Probability of clean mid-air block if jumping in shooter's lane */
  blockChance: number;
  distToShooter: number;
}

/**
 * Computes honest 3D shot contest level ('open' | 'contested' | 'smothered')
 * from defender distance, shooting-lane alignment, and active jump/contest state.
 */
export function evaluateShotContest(
  shooterPos: Vec3,
  defenderPos: Vec3,
  defenderAnimState: PlayerAnimState,
  rimPos: Vec3 = { x: COURT_CONSTANTS.RIM_X, y: COURT_CONSTANTS.RIM_Y, z: COURT_CONSTANTS.RIM_Z },
): ShotContestResult {
  if (defenderAnimState === 'ANKLE_BROKEN') {
    const dist = Math.hypot(defenderPos.x - shooterPos.x, defenderPos.z - shooterPos.z);
    return { level: 'open', contestFactor: 0, blockChance: 0, distToShooter: dist };
  }

  const toRimX = rimPos.x - shooterPos.x;
  const toRimZ = rimPos.z - shooterPos.z;
  const rimDist = Math.hypot(toRimX, toRimZ) || 1;
  const dirX = toRimX / rimDist;
  const dirZ = toRimZ / rimDist;

  const dx = defenderPos.x - shooterPos.x;
  const dz = defenderPos.z - shooterPos.z;
  const dist = Math.hypot(dx, dz);

  const projForward = dx * dirX + dz * dirZ;
  const perpDist = Math.abs(dx * -dirZ + dz * dirX);

  const isJumpingContest =
    defenderAnimState === 'DEF_BLOCK' || defenderAnimState === 'DEF_CONTEST';
  const isActiveGuard =
    defenderAnimState === 'DEF_STANCE' ||
    defenderAnimState === 'DEF_SLIDE' ||
    defenderAnimState === 'DEF_REACH';

  const reachBonus = isJumpingContest ? 0.36 : isActiveGuard ? 0.12 : 0;
  const inFront = projForward >= -0.22 && projForward <= 2.75 + reachBonus;

  if (!inFront && dist > 1.25) {
    return { level: 'open', contestFactor: 0.08, blockChance: 0, distToShooter: dist };
  }

  // Smothered: defender directly in shooter's pocket / closeout jump
  if (
    (dist <= 1.38 + reachBonus && perpDist <= 0.78 && projForward > -0.15) ||
    (isJumpingContest && dist <= 1.72 && perpDist <= 0.72 && projForward > 0)
  ) {
    const factor = Math.min(1, 0.84 + (isJumpingContest ? 0.16 : 0.08));
    const blockChance =
      defenderAnimState === 'DEF_BLOCK'
        ? Math.max(0.25, 0.78 - dist * 0.26)
        : defenderAnimState === 'DEF_CONTEST'
          ? Math.max(0.1, 0.42 - dist * 0.16)
          : 0.06;
    return {
      level: 'smothered',
      contestFactor: factor,
      blockChance,
      distToShooter: dist,
    };
  }

  // Contested: hand in visual range or moderate gap
  if ((dist <= 2.35 + reachBonus && perpDist <= 1.18) || dist <= 1.65) {
    const t = 1 - Math.min(1, Math.max(0, (dist - 1.3) / 1.35));
    const factor = 0.36 + t * 0.36 + (isJumpingContest ? 0.14 : 0);
    const blockChance =
      defenderAnimState === 'DEF_BLOCK' && dist <= 2.05
        ? Math.max(0.05, 0.36 - dist * 0.12)
        : 0;
    return {
      level: 'contested',
      contestFactor: Math.min(0.82, factor),
      blockChance,
      distToShooter: dist,
    };
  }

  return { level: 'open', contestFactor: 0.05, blockChance: 0, distToShooter: dist };
}

export interface DefenderBrain {
  difficulty: DifficultyLevel;
  pos: Vec3;
  velX: number;
  velZ: number;
  facingYaw: number;
  /** Delayed perception of ball-handler position (human-like reaction delay) */
  perceivedTargetX: number;
  perceivedTargetZ: number;
  perceptionTimer: number;
  /** Tracks lateral momentum to evaluate honest ankle breakers */
  lateralMomentum: number;
  lastLateralDirX: number;
  lastLateralDirZ: number;
  /** Timers & cooldowns */
  ankleBrokenTimer: number;
  ankleSlideVelX: number;
  ankleSlideVelZ: number;
  stealCooldownTimer: number;
  reactionJumpDelayTimer: number;
  pendingJumpKind: 'none' | 'contest' | 'block';
  pendingShotAttackTimer: number;
  /** CPU offense decision timers */
  cpuPhase: 'clear' | 'probe' | 'drive' | 'create_space';
  cpuDecisionTimer: number;
  cpuFintCooldown: number;
  cpuDriveSign: -1 | 1;
}

export function createDefenderBrain(
  difficulty: DifficultyLevel,
  initialPos: Vec3 = { x: 0, y: 0, z: -2.25 },
): DefenderBrain {
  return {
    difficulty,
    pos: { x: initialPos.x, y: 0, z: initialPos.z },
    velX: 0,
    velZ: 0,
    facingYaw: 0,
    perceivedTargetX: 0,
    perceivedTargetZ: -0.7,
    perceptionTimer: 0,
    lateralMomentum: 0,
    lastLateralDirX: 0,
    lastLateralDirZ: 0,
    ankleBrokenTimer: 0,
    ankleSlideVelX: 0,
    ankleSlideVelZ: 0,
    stealCooldownTimer: 1.5,
    reactionJumpDelayTimer: 0,
    pendingJumpKind: 'none',
    pendingShotAttackTimer: 0,
    cpuPhase: 'probe',
    cpuDecisionTimer: 0.9,
    cpuFintCooldown: 1.2,
    cpuDriveSign: 1,
  };
}

export interface DefenderStepInput {
  dt: number;
  role: 'defense' | 'offense' | 'rebound';
  opponentPos: Vec3;
  opponentHasBall: boolean;
  opponentAnimState: PlayerAnimState;
  ballPos: Vec3;
  needsClear: boolean;
  shotClock: number;
  animLocked: boolean;
  animState: PlayerAnimState;
  rng?: () => number;
}

export interface DefenderStepOutput {
  moveX: number;
  moveZ: number;
  speed: number;
  moveTier: 'idle' | 'walk' | 'jog' | 'sprint';
  isDefensiveSlide: boolean;
  facingYaw: number;
  triggerReach: boolean;
  triggerContest: boolean;
  triggerBlock: boolean;
  triggerFint: FintKind | null;
  triggerShot: { eval: ShotMeterEval; isFadeaway: boolean } | null;
  triggerLayup: boolean;
  triggerDunk: boolean;
  checkStealAttempt: boolean;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Evaluates whether a player fint honestly breaks the defender's ankles.
 * Fires when defender has built lateral momentum or is reaching, and player fints at 1.0–3.7m.
 */
export function tryTriggerAnkleBreaker(
  brain: DefenderBrain,
  attackerPos: Vec3,
  fintKind: FintKind,
  attackerMoveX: number,
  attackerMoveZ: number,
  defenderAnimState: PlayerAnimState = 'DEF_SLIDE',
  rng: () => number = Math.random,
): boolean {
  if (brain.ankleBrokenTimer > 0 || isBrainAirborne(brain, defenderAnimState)) {
    return false;
  }
  const dist = Math.hypot(brain.pos.x - attackerPos.x, brain.pos.z - attackerPos.z);
  if (dist < 1.0 || dist > 3.75) {
    return false;
  }

  const tuning = DIFFICULTY_TUNING[brain.difficulty];
  const momentumSpeed = brain.lateralMomentum;
  const moveMag = Math.hypot(attackerMoveX, attackerMoveZ);

  // Check counter-direction against defender's lateral slide momentum
  let counterScore = 0;
  if (momentumSpeed > 1.25 && moveMag > 0.15) {
    const dot =
      (brain.lastLateralDirX * attackerMoveX + brain.lastLateralDirZ * attackerMoveZ) /
      moveMag;
    if (dot < -0.15) {
      counterScore = 0.62;
    } else if (dot < 0.25) {
      counterScore = 0.36;
    }
  } else if (momentumSpeed > 1.85) {
    counterScore = 0.44;
  }

  if (fintKind === 'step_back' || fintKind === 'spin_move') {
    counterScore += 0.24;
  } else if (fintKind === 'between_the_legs' || fintKind === 'behind_the_back') {
    counterScore += 0.18;
  } else {
    counterScore += 0.14;
  }

  // Extra vulnerability if defender just whiffed a reach steal
  if (brain.stealCooldownTimer > tuning.stealIntervalSec - 0.65) {
    counterScore += 0.45;
  }

  const prob = Math.min(0.92, counterScore * tuning.ankleBrokenSusceptibility);
  if (prob < 0.30 || rng() > prob) {
    return false;
  }

  // Trigger honest ANKLE_BROKEN stumble away from attacker's new direction
  brain.ankleBrokenTimer = 1.55;
  const sideSign =
    Math.abs(brain.lastLateralDirX) > 0.15
      ? Math.sign(brain.lastLateralDirX)
      : attackerPos.x >= brain.pos.x
        ? -1
        : 1;
  brain.ankleSlideVelX = sideSign * 2.8;
  brain.ankleSlideVelZ = 0.9;
  brain.velX = brain.ankleSlideVelX;
  brain.velZ = brain.ankleSlideVelZ;
  brain.lateralMomentum = 0;
  brain.pendingJumpKind = 'none';
  brain.reactionJumpDelayTimer = 0;
  return true;
}

function isBrainAirborne(_brain: DefenderBrain, animState?: PlayerAnimState): boolean {
  return (
    animState === 'DEF_BLOCK' ||
    animState === 'DEF_CONTEST' ||
    animState === 'JUMP_SHOT' ||
    animState === 'FADEAWAY' ||
    animState === 'LAYUP' ||
    animState === 'DUNK' ||
    animState === 'RIM_HANG'
  );
}

export function notifyDefenderOfPumpFake(
  brain: DefenderBrain,
  shooterPos: Vec3,
  defenderAnimState: PlayerAnimState,
  rng: () => number = Math.random,
): boolean {
  if (brain.ankleBrokenTimer > 0 || isBrainAirborne(brain, defenderAnimState)) {
    return false;
  }
  const dist = Math.hypot(brain.pos.x - shooterPos.x, brain.pos.z - shooterPos.z);
  if (dist > 2.65) return false;

  const tuning = DIFFICULTY_TUNING[brain.difficulty];
  if (rng() <= tuning.pumpFakeBiteProb) {
    brain.reactionJumpDelayTimer = 0.08;
    brain.pendingJumpKind = 'contest';
    return true;
  }
  return false;
}

export function notifyDefenderOfShot(
  brain: DefenderBrain,
  shooterPos: Vec3,
  defenderAnimState: PlayerAnimState,
): void {
  if (brain.ankleBrokenTimer > 0 || isBrainAirborne(brain, defenderAnimState)) {
    return;
  }
  const dist = Math.hypot(brain.pos.x - shooterPos.x, brain.pos.z - shooterPos.z);
  if (dist > 2.85) return;

  const tuning = DIFFICULTY_TUNING[brain.difficulty];
  brain.reactionJumpDelayTimer = Math.max(0.05, tuning.reactionDelaySec * 0.55);
  brain.pendingJumpKind = dist <= 1.85 ? 'block' : 'contest';
}

function buildCpuShotEval(difficulty: DifficultyLevel, rng: () => number): ShotMeterEval {
  const tuning = DIFFICULTY_TUNING[difficulty];
  if (rng() <= tuning.cpuShotGreenProb) {
    const val = 0.72 + (rng() - 0.5) * 0.06;
    return {
      grade: 'perfect',
      meterValue: val,
      delta: val - 0.74,
      errorOutside: 0,
    };
  }
  const early = rng() < 0.5;
  const err = 0.07 + rng() * 0.14;
  return {
    grade: early ? 'early' : 'late',
    meterValue: early ? 0.58 - err : 0.86 + err * 0.6,
    delta: early ? -(0.14 + err) : 0.14 + err,
    errorOutside: err,
  };
}

export function stepDefenderAI(
  brain: DefenderBrain,
  input: DefenderStepInput,
): DefenderStepOutput {
  const dt = Math.min(0.05, Math.max(0.0001, input.dt));
  const rng = input.rng ?? Math.random;
  const tuning = DIFFICULTY_TUNING[brain.difficulty];

  const out: DefenderStepOutput = {
    moveX: 0,
    moveZ: 0,
    speed: 0,
    moveTier: 'idle',
    isDefensiveSlide: false,
    facingYaw: brain.facingYaw,
    triggerReach: false,
    triggerContest: false,
    triggerBlock: false,
    triggerFint: null,
    triggerShot: null,
    triggerLayup: false,
    triggerDunk: false,
    checkStealAttempt: false,
  };

  // 1. Handle ANKLE_BROKEN stumble/recovery state first
  if (brain.ankleBrokenTimer > 0) {
    brain.ankleBrokenTimer = Math.max(0, brain.ankleBrokenTimer - dt);
    const decay = Math.exp(-3.4 * dt);
    brain.ankleSlideVelX *= decay;
    brain.ankleSlideVelZ *= decay;
    brain.velX = brain.ankleSlideVelX;
    brain.velZ = brain.ankleSlideVelZ;
    const nextPos = resolveCourtCollisions({
      x: brain.pos.x + brain.velX * dt,
      y: 0,
      z: brain.pos.z + brain.velZ * dt,
    });
    brain.pos.x = nextPos.x;
    brain.pos.z = nextPos.z;
    out.speed = Math.hypot(brain.velX, brain.velZ);
    out.facingYaw = brain.facingYaw;
    return out;
  }

  // 2. Update delayed perception (honest reaction lag)
  brain.perceptionTimer -= dt;
  if (brain.perceptionTimer <= 0) {
    brain.perceptionTimer = tuning.reactionDelaySec;
    brain.perceivedTargetX = input.opponentPos.x;
    brain.perceivedTargetZ = input.opponentPos.z;
  }

  if (brain.stealCooldownTimer > 0) {
    brain.stealCooldownTimer = Math.max(0, brain.stealCooldownTimer - dt);
  }

  // Pending block/contest reaction jump
  if (brain.pendingJumpKind !== 'none') {
    brain.reactionJumpDelayTimer -= dt;
    if (brain.reactionJumpDelayTimer <= 0) {
      if (brain.pendingJumpKind === 'block') {
        out.triggerBlock = true;
      } else {
        out.triggerContest = true;
      }
      brain.pendingJumpKind = 'none';
    }
  }

  if (input.animLocked) {
    const decay = Math.exp(-10 * dt);
    brain.velX *= decay;
    brain.velZ *= decay;
    out.speed = Math.hypot(brain.velX, brain.velZ);
    return out;
  }

  const rimX = COURT_CONSTANTS.RIM_X;
  const rimZ = COURT_CONSTANTS.RIM_Z;

  // 3. Rebound pursuit (when ball is loose/flying after shot)
  if (input.role === 'rebound') {
    const dx = input.ballPos.x - brain.pos.x;
    const dz = input.ballPos.z - brain.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const desiredSpeed = dist > 0.35 ? MOVEMENT_SPEEDS.SPRINT * tuning.speedMultiplier : 0;
    const tx = desiredSpeed > 0 ? (dx / dist) * desiredSpeed : 0;
    const tz = desiredSpeed > 0 ? (dz / dist) * desiredSpeed : 0;
    const blend = 1 - Math.exp(-10 * dt);
    brain.velX += (tx - brain.velX) * blend;
    brain.velZ += (tz - brain.velZ) * blend;
    const resolved = resolveCourtCollisions({
      x: brain.pos.x + brain.velX * dt,
      y: 0,
      z: brain.pos.z + brain.velZ * dt,
    });
    brain.pos.x = resolved.x;
    brain.pos.z = resolved.z;
    out.speed = Math.hypot(brain.velX, brain.velZ);
    out.moveX = brain.velX;
    out.moveZ = brain.velZ;
    out.moveTier = out.speed > 4.6 ? 'sprint' : out.speed > 2.2 ? 'jog' : out.speed > 0.2 ? 'walk' : 'idle';
    const ballYaw = Math.atan2(-(input.ballPos.x - brain.pos.x), -(input.ballPos.z - brain.pos.z));
    brain.facingYaw = lerpAngle(brain.facingYaw, ballYaw, 1 - Math.exp(-12 * dt));
    out.facingYaw = brain.facingYaw;

    // Jump for high rebound near rim
    if (dist < 1.35 && input.ballPos.y > 1.35 && input.ballPos.y < 2.65 && rng() < 0.12) {
      out.triggerContest = true;
    }
    return out;
  }

  // 4. CPU OFFENSE (when AI has possession in 1v1)
  if (input.role === 'offense') {
    const toRimX = rimX - brain.pos.x;
    const toRimZ = rimZ - brain.pos.z;
    const rimDist = Math.hypot(toRimX, toRimZ) || 1;
    const playerDist = Math.hypot(
      input.opponentPos.x - brain.pos.x,
      input.opponentPos.z - brain.pos.z,
    );

    if (input.needsClear) {
      brain.cpuPhase = 'clear';
    } else if (brain.cpuPhase === 'clear') {
      brain.cpuPhase = 'probe';
      brain.cpuDecisionTimer = 0.55;
    }

    if (brain.cpuFintCooldown > 0) {
      brain.cpuFintCooldown = Math.max(0, brain.cpuFintCooldown - dt);
    }
    brain.cpuDecisionTimer -= dt;

    let targetX = brain.pos.x;
    let targetZ = brain.pos.z;
    let desiredSpeed = 0;

    if (brain.cpuPhase === 'clear') {
      // Sprint behind 3-point arc to clear
      targetX = Math.max(-3.0, Math.min(3.0, brain.pos.x * 0.5));
      targetZ = 0.65;
      desiredSpeed = MOVEMENT_SPEEDS.SPRINT * tuning.speedMultiplier;
      if (getShotZonePoints(brain.pos.x, brain.pos.z) === 3) {
        brain.cpuPhase = 'probe';
        brain.cpuDecisionTimer = 0.45;
      }
    } else if (brain.cpuPhase === 'probe') {
      // Face up around arc or wing, execute occasional crossover/between-legs, pick drive or pull-up
      const laneOpen = playerDist > 1.75 || Math.abs(input.opponentPos.x - brain.pos.x) > 0.95;
      targetX = rimX + brain.cpuDriveSign * 0.85;
      targetZ = Math.min(0.45, Math.max(-3.6, brain.pos.z - 0.9));
      desiredSpeed = MOVEMENT_SPEEDS.JOG * tuning.speedMultiplier;

      if (brain.cpuFintCooldown <= 0 && playerDist < 3.2 && rng() < 0.045 * tuning.cpuShotAggression) {
        const fints: FintKind[] = ['crossover', 'between_the_legs', 'behind_the_back'];
        out.triggerFint = fints[Math.floor(rng() * fints.length)];
        brain.cpuFintCooldown = 1.6;
        brain.cpuDriveSign = (brain.cpuDriveSign === 1 ? -1 : 1) as -1 | 1;
      }

      if (brain.cpuDecisionTimer <= 0) {
        if (input.shotClock <= 3.6) {
          out.triggerShot = {
            eval: buildCpuShotEval(brain.difficulty, rng),
            isFadeaway: playerDist < 1.65,
          };
          brain.cpuDecisionTimer = 1.2;
        } else if (laneOpen && rng() < 0.68) {
          brain.cpuPhase = 'drive';
          brain.cpuDecisionTimer = 1.15;
        } else if (playerDist >= 1.9 && rimDist <= 6.2 && rng() < 0.55) {
          out.triggerShot = {
            eval: buildCpuShotEval(brain.difficulty, rng),
            isFadeaway: false,
          };
          brain.cpuDecisionTimer = 1.2;
        } else {
          brain.cpuPhase = 'create_space';
          brain.cpuDriveSign = (brain.cpuDriveSign === 1 ? -1 : 1) as -1 | 1;
          brain.cpuDecisionTimer = 0.65;
        }
      }
    } else if (brain.cpuPhase === 'create_space') {
      targetX = Math.max(-4.5, Math.min(4.5, brain.pos.x + brain.cpuDriveSign * 2.1));
      targetZ = Math.min(0.55, Math.max(-2.6, brain.pos.z + 0.45));
      desiredSpeed = MOVEMENT_SPEEDS.SPRINT * tuning.speedMultiplier;
      if (brain.cpuDecisionTimer <= 0) {
        if (playerDist >= 1.7 || input.shotClock <= 4.0) {
          out.triggerShot = {
            eval: buildCpuShotEval(brain.difficulty, rng),
            isFadeaway: playerDist < 1.55,
          };
          brain.cpuPhase = 'probe';
          brain.cpuDecisionTimer = 1.1;
        } else {
          brain.cpuPhase = 'drive';
          brain.cpuDecisionTimer = 1.0;
        }
      }
    } else if (brain.cpuPhase === 'drive') {
      targetX = rimX + brain.cpuDriveSign * 0.25;
      targetZ = rimZ + 0.95;
      desiredSpeed = MOVEMENT_SPEEDS.SPRINT * tuning.speedMultiplier;

      if (rimDist <= 2.35 && brain.pos.z > COURT_CONSTANTS.BACKBOARD_Z + 0.35) {
        if (rimDist <= 2.55 && playerDist > 1.35 && rng() < 0.55) {
          out.triggerDunk = true;
        } else {
          out.triggerLayup = true;
        }
        brain.cpuPhase = 'probe';
        brain.cpuDecisionTimer = 1.2;
      } else if (brain.cpuDecisionTimer <= 0 || input.shotClock <= 3.2) {
        if (rimDist > 2.2) {
          out.triggerShot = {
            eval: buildCpuShotEval(brain.difficulty, rng),
            isFadeaway: playerDist < 1.5,
          };
        } else {
          out.triggerLayup = true;
        }
        brain.cpuPhase = 'probe';
        brain.cpuDecisionTimer = 1.1;
      }
    }

    const dx = targetX - brain.pos.x;
    const dz = targetZ - brain.pos.z;
    const d = Math.hypot(dx, dz);
    const vx = d > 0.12 ? (dx / d) * desiredSpeed : 0;
    const vz = d > 0.12 ? (dz / d) * desiredSpeed : 0;
    const blend = 1 - Math.exp(-10.5 * dt);
    brain.velX += (vx - brain.velX) * blend;
    brain.velZ += (vz - brain.velZ) * blend;

    const resolved = resolveCourtCollisions({
      x: brain.pos.x + brain.velX * dt,
      y: 0,
      z: brain.pos.z + brain.velZ * dt,
    });
    brain.pos.x = resolved.x;
    brain.pos.z = resolved.z;

    out.speed = Math.hypot(brain.velX, brain.velZ);
    out.moveX = brain.velX;
    out.moveZ = brain.velZ;
    out.moveTier =
      out.speed > 4.6 ? 'sprint' : out.speed > 2.3 ? 'jog' : out.speed > 0.25 ? 'walk' : 'idle';
    const rimYaw = Math.atan2(-(rimX - brain.pos.x), -(rimZ - brain.pos.z));
    const moveYaw = out.speed > 1.2 ? Math.atan2(-brain.velX, -brain.velZ) : rimYaw;
    brain.facingYaw = lerpAngle(brain.facingYaw, out.speed > 2.2 ? moveYaw : rimYaw, 1 - Math.exp(-10 * dt));
    out.facingYaw = brain.facingYaw;
    return out;
  }

  // 5. DEFENDER AI (guarding ball-handler along the ball-to-rim line)
  const bhX = brain.perceivedTargetX;
  const bhZ = brain.perceivedTargetZ;
  const bhToRimX = rimX - bhX;
  const bhToRimZ = rimZ - bhZ;
  const bhRimDist = Math.hypot(bhToRimX, bhToRimZ) || 1;
  const dirToRimX = bhToRimX / bhRimDist;
  const dirToRimZ = bhToRimZ / bhRimDist;

  // Tighter gap inside the paint so defender protects the rim
  const adaptiveGap =
    bhRimDist < 3.4 ? Math.min(1.12, tuning.guardGapMeters * 0.78) : tuning.guardGapMeters;
  const guardX = bhX + dirToRimX * Math.min(adaptiveGap, bhRimDist * 0.62);
  const guardZ = bhZ + dirToRimZ * Math.min(adaptiveGap, bhRimDist * 0.62);

  const toGuardX = guardX - brain.pos.x;
  const toGuardZ = guardZ - brain.pos.z;
  const guardErr = Math.hypot(toGuardX, toGuardZ);

  const maxSpeed =
    (guardErr > 2.4 ? MOVEMENT_SPEEDS.SPRINT : MOVEMENT_SPEEDS.JOG) * tuning.speedMultiplier;
  const desiredSpeed =
    guardErr < 0.14 ? 0 : Math.min(maxSpeed, guardErr * 5.2);

  const targetVx = guardErr > 0.14 ? (toGuardX / guardErr) * desiredSpeed : 0;
  const targetVz = guardErr > 0.14 ? (toGuardZ / guardErr) * desiredSpeed : 0;

  // Lateral inertia makes defender realistically susceptible to crossovers
  const accelLambda = guardErr > 2.4 ? 9.0 : 6.6;
  const blend = 1 - Math.exp(-accelLambda * dt);
  brain.velX += (targetVx - brain.velX) * blend;
  brain.velZ += (targetVz - brain.velZ) * blend;

  const resolved = resolveCourtCollisions({
    x: brain.pos.x + brain.velX * dt,
    y: 0,
    z: brain.pos.z + brain.velZ * dt,
  });
  brain.pos.x = resolved.x;
  brain.pos.z = resolved.z;

  const actualSpeed = Math.hypot(brain.velX, brain.velZ);
  // Always face ball-handler when defending!
  const faceX = input.opponentPos.x - brain.pos.x;
  const faceZ = input.opponentPos.z - brain.pos.z;
  const faceDist = Math.hypot(faceX, faceZ) || 1;
  const desiredYaw = Math.atan2(-faceX, -faceZ);
  brain.facingYaw = lerpAngle(brain.facingYaw, desiredYaw, 1 - Math.exp(-14 * dt));

  // Track lateral component relative to facing direction for Ankle Breaker physics
  const rightX = faceZ / faceDist;
  const rightZ = -faceX / faceDist;
  const lateralVel = brain.velX * rightX + brain.velZ * rightZ;
  brain.lateralMomentum = brain.lateralMomentum * Math.exp(-3.0 * dt) + Math.abs(lateralVel) * dt * 2.8;
  if (Math.abs(lateralVel) > 0.4) {
    const sign = Math.sign(lateralVel);
    brain.lastLateralDirX = rightX * sign;
    brain.lastLateralDirZ = rightZ * sign;
  }

  // Steal reach attempt when player dribbles within close pocket
  const trueDist = Math.hypot(input.opponentPos.x - brain.pos.x, input.opponentPos.z - brain.pos.z);
  if (
    input.opponentHasBall &&
    trueDist <= 1.28 &&
    brain.stealCooldownTimer <= 0 &&
    input.opponentAnimState !== 'HOLD_AIM' &&
    input.opponentAnimState !== 'JUMP_SHOT' &&
    input.opponentAnimState !== 'FADEAWAY' &&
    input.opponentAnimState !== 'LAYUP' &&
    input.opponentAnimState !== 'DUNK'
  ) {
    brain.stealCooldownTimer = tuning.stealIntervalSec;
    out.triggerReach = true;
    if (rng() <= tuning.stealReachSuccessProb) {
      out.checkStealAttempt = true;
    }
  }

  out.moveX = brain.velX;
  out.moveZ = brain.velZ;
  out.speed = actualSpeed;
  out.facingYaw = brain.facingYaw;
  out.isDefensiveSlide = true;
  out.moveTier =
    actualSpeed > 4.2 ? 'sprint' : actualSpeed > 1.8 ? 'jog' : actualSpeed > 0.25 ? 'walk' : 'idle';

  return out;
}
