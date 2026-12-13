import { COURT_CONSTANTS, solveLaunchVelocityForTarget } from './physics';
import type { ContestLevel, ShotTimingGrade, Vec3 } from './types';

export interface GreenWindow {
  center: number;
  halfWidth: number;
  min: number;
  max: number;
}

export interface ShotMeterContext {
  distMeters: number;
  isMoving: boolean;
  styleBonus: boolean;
  stamina: number; // 0..1
  contestLevel?: ContestLevel;
  ankleBreakerBuff?: boolean;
}

export interface ShotMeterEval {
  grade: ShotTimingGrade;
  meterValue: number;
  /** Signed offset relative to green center (negative = early, positive = late) */
  delta: number;
  /** 0 when inside green window, positive magnitude outside */
  errorOutside: number;
}

const METER_FILL_SECONDS = 0.84;

/**
 * Advances the Shot Meter smoothly from 0 -> 1 over METER_FILL_SECONDS,
 * then gently descends if held too long so timing feels physical and readable.
 */
export function computeShotMeterValue(chargeSec: number): number {
  if (chargeSec <= 0) return 0;
  const phase = chargeSec / METER_FILL_SECONDS;
  if (phase <= 1) {
    // Slight ease-out curve near the sweet spot for responsive release feel
    return Math.pow(phase, 0.92);
  }
  const over = Math.min(1, phase - 1);
  return Math.max(0.1, 1 - over * 0.9);
}

/**
 * Computes the dynamic GREEN release window based on shot distance, movement,
 * crossover/step-back style bonus, remaining stamina, defensive contest, and ankle-breaker buff.
 */
export function computeGreenWindow(ctx: ShotMeterContext): GreenWindow {
  const center = 0.74;
  // Base width ~0.184 at free throw (4.5m)
  let halfWidth = 0.092;

  // Distance penalty past 4.5m
  const extraDist = Math.max(0, ctx.distMeters - 4.5);
  halfWidth -= Math.min(0.032, extraDist * 0.011);

  // Moving pull-up / drift shot tightens timing window
  if (ctx.isMoving) {
    halfWidth -= 0.018;
  }

  // Low stamina tightens release consistency
  if (ctx.stamina < 0.25) {
    halfWidth -= 0.016;
  }

  // Rhythm bonus right after crossover / step-back / behind-the-back / spin
  if (ctx.styleBonus) {
    halfWidth += 0.018;
  }

  // Defender contest rating
  if (ctx.contestLevel === 'contested') {
    halfWidth -= 0.014;
  } else if (ctx.contestLevel === 'smothered') {
    halfWidth -= 0.032;
  }

  // Ankle-breaker open shot reward
  if (ctx.ankleBreakerBuff) {
    halfWidth += 0.024;
  }

  halfWidth = Math.max(0.032, Math.min(0.135, halfWidth));
  const min = Math.max(0.15, center - halfWidth);
  const max = Math.min(0.96, center + halfWidth);

  return { center, halfWidth, min, max };
}

export function evaluateShotMeter(
  meterValue: number,
  window: GreenWindow,
): ShotMeterEval {
  const clamped = Math.max(0, Math.min(1, meterValue));
  const delta = clamped - window.center;

  if (clamped >= window.min && clamped <= window.max) {
    return {
      grade: 'perfect',
      meterValue: clamped,
      delta,
      errorOutside: 0,
    };
  }
  if (clamped < window.min) {
    return {
      grade: 'early',
      meterValue: clamped,
      delta,
      errorOutside: window.min - clamped,
    };
  }
  return {
    grade: 'late',
    meterValue: clamped,
    delta,
    errorOutside: clamped - window.max,
  };
}

export interface ShotPlanFromMeter {
  target: Vec3;
  flightTime: number;
  grade: ShotTimingGrade;
}

/**
 * Converts Shot Meter timing into an honest 3D ballistic target & flight time
 * fed into `physics.ts` (`solveLaunchVelocityForTarget`) at the exact release frame.
 */
export function buildShotPlanFromMeter(
  releaseOrigin: Vec3,
  evalRes: ShotMeterEval,
  isFadeaway = false,
): ShotPlanFromMeter {
  const rimX = COURT_CONSTANTS.RIM_X;
  const rimY = COURT_CONSTANTS.RIM_Y;
  const rimZ = COURT_CONSTANTS.RIM_Z;

  const toRimX = rimX - releaseOrigin.x;
  const toRimZ = rimZ - releaseOrigin.z;
  const horizDist = Math.hypot(toRimX, toRimZ) || 1;
  const dirX = toRimX / horizDist;
  const dirZ = toRimZ / horizDist;

  // Base flight time scales cleanly with distance for a ~48-50 deg arc
  const baseFlightTime = 1.04 + (horizDist - 4.3) * 0.055 + (isFadeaway ? 0.04 : 0);

  let powerScale = 1.0;
  if (evalRes.grade === 'early') {
    // Shortens arc proportionally (still has rim/bank chance on small errors)
    powerScale = Math.max(0.78, 0.955 - evalRes.errorOutside * 0.36);
  } else if (evalRes.grade === 'late') {
    // Overshoots slightly toward backboard (can bank in!)
    powerScale = Math.min(1.22, 1.045 + evalRes.errorOutside * 0.42);
  }

  const aimedDist = horizDist * powerScale;
  const target: Vec3 = {
    x: releaseOrigin.x + dirX * aimedDist,
    y: rimY,
    z: releaseOrigin.z + dirZ * aimedDist,
  };

  return {
    target,
    flightTime: baseFlightTime * (0.95 + 0.05 * powerScale),
    grade: evalRes.grade,
  };
}

/**
 * Solves a soft, high-percentage layup arc off the shooter's square or directly over the front rim.
 */
export function computeLayupLaunchVelocity(releaseOrigin: Vec3): Vec3 {
  const rimX = COURT_CONSTANTS.RIM_X;
  const rimZ = COURT_CONSTANTS.RIM_Z;
  const sideRatio = Math.abs(releaseOrigin.x) / Math.max(0.5, Math.hypot(releaseOrigin.x, releaseOrigin.z - rimZ));

  // If driving from an angle, softly kiss the shooter's square; if straight on, drop over front rim
  const useBank = sideRatio > 0.32 && releaseOrigin.z > COURT_CONSTANTS.BACKBOARD_Z + 0.35;
  const target: Vec3 = useBank
    ? {
        x: Math.sign(releaseOrigin.x) * 0.14,
        y: COURT_CONSTANTS.RIM_Y + 0.24,
        z: COURT_CONSTANTS.BACKBOARD_Z + 0.14,
      }
    : {
        x: rimX,
        y: COURT_CONSTANTS.RIM_Y + 0.03,
        z: rimZ,
      };
  return solveLaunchVelocityForTarget(releaseOrigin, target, 0.54);
}
