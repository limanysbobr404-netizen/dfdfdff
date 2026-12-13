import * as THREE from 'three';
import {
  RIG_LIMB_LENGTHS,
  clamp01,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  solveArmTwoBoneIK,
  solveLegTwoBoneIK,
  stepSpring1D,
  type Spring1DState,
} from './ik';
import { resolveCourtCollisions } from './movement';
import type { PlayerRig } from './playerModel';
import type { DunkStyle, FintKind, PlayerAnimState, Vec3 } from './types';

export interface Vec3Euler {
  x: number;
  y: number;
  z: number;
}

export interface PlayerPose {
  hipsPos: Vec3;
  hipsRot: Vec3Euler;
  spineRot: Vec3Euler;
  chestRot: Vec3Euler;
  neckRot: Vec3Euler;
  headRot: Vec3Euler;
  lShoulder: Vec3Euler;
  lElbow: Vec3Euler;
  lForearmY: number;
  lWrist: Vec3Euler;
  rShoulder: Vec3Euler;
  rElbow: Vec3Euler;
  rForearmY: number;
  rWrist: Vec3Euler;
  lHip: Vec3Euler;
  lKnee: Vec3Euler;
  lAnkle: Vec3Euler;
  rHip: Vec3Euler;
  rKnee: Vec3Euler;
  rAnkle: Vec3Euler;
  headbandTailPitch: number;
  headbandTailRoll: number;
  shortsFlutter: number;
  isGroundedPose: boolean;
  ballControl: 'dribble' | 'two_hands' | 'right_hand' | 'free';
  dribbleHand: 'right' | 'left';
  dribbleContactWeight: number;
  ballLocalPos: Vec3;
  ballSquash: number;
}

export interface AnimatorEvents {
  release: boolean;
  releaseKind: 'jump' | 'fadeaway' | 'layup';
  dunkSlam: boolean;
  dunkStyle: DunkStyle;
  dunkLand: boolean;
  dribbleBounce: boolean;
  dribbleIntensity: number;
  shoeSqueak: boolean;
  jumpTakeoff: boolean;
  landDust: boolean;
  strideDust: boolean;
}

export interface LocomotionSync {
  moveTier: 'idle' | 'walk' | 'jog' | 'sprint';
  speed: number;
  isHardCut: boolean;
  hasBall: boolean;
  worldPos: Vec3;
  facingYaw: number;
  isDefending?: boolean;
  isDefensiveSlide?: boolean;
}

export interface AnimatorSnapshot {
  state: PlayerAnimState;
  stateTime: number;
  activeHand: 'right' | 'left';
  dunkStyle: DunkStyle;
  crossoverStyleActive: boolean;
  stepBackFadeReady: boolean;
  playerPos: Vec3;
  facingYaw: number;
  isMovementLocked: boolean;
}

const BALL_RADIUS = 0.12;

const RELEASE_TIME_JUMP = 0.21;
const RELEASE_TIME_FADEAWAY = 0.22;
const RELEASE_TIME_LAYUP = 0.36;
const JUMP_DURATION = 0.78;
const FADEAWAY_DURATION = 0.84;
const LAYUP_DURATION = 0.74;
const DUNK_DURATION = 0.50;
const DUNK_SLAM_TIME = 0.42;
const RIM_HANG_DURATION = 0.24;
const DUNK_LAND_DURATION = 0.38;
const CROSSOVER_DURATION = 0.40;
const BEHIND_BACK_DURATION = 0.46;
const BETWEEN_LEGS_DURATION = 0.44;
const STEP_BACK_DURATION = 0.48;
const SPIN_MOVE_DURATION = 0.52;
const PUMP_FAKE_DURATION = 0.34;
const CATCH_REBOUND_DURATION = 0.24;
const DEF_REACH_DURATION = 0.38;
const DEF_CONTEST_DURATION = 0.68;
const DEF_BLOCK_DURATION = 0.72;
const ANKLE_BROKEN_DURATION = 1.55;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Evaluates a piecewise smoothstep keyframe curve `[[t0, v0], [t1, v1], ...]`.
 */
function sampleKeys(keys: ReadonlyArray<readonly [number, number]>, t: number): number {
  if (keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t <= t1) {
      const span = Math.max(1e-5, t1 - t0);
      return lerp(v0, v1, smoothstep01((t - t0) / span));
    }
  }
  return keys[keys.length - 1][1];
}

// Authored 6-keyframe basketball dribble profile:
// 0.00->0.26 palm accelerates ball down; 0.26->0.44 free snap to y=0.12;
// 0.44->0.64 rebound up; 0.64->1.00 cushioned palm catch & rise.
const DRIBBLE_HEIGHT_NORM_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0.0, 1.0],
  [0.14, 0.84],
  [0.28, 0.42],
  [0.44, 0.0],
  [0.58, 0.46],
  [0.72, 0.78],
  [0.88, 0.96],
  [1.0, 1.0],
];

const DRIBBLE_CONTACT_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0.0, 1.0],
  [0.24, 1.0],
  [0.32, 0.0],
  [0.56, 0.0],
  [0.68, 1.0],
  [1.0, 1.0],
];

const DRIBBLE_WRIST_SNAP_KEYS: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.16],
  [0.18, -0.18],
  [0.34, -0.62],
  [0.48, -0.22],
  [0.68, 0.30],
  [0.88, 0.22],
  [1.0, 0.16],
];

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function dampVal(cur: number, target: number, lambda: number, dt: number): number {
  return lerp(cur, target, 1 - Math.exp(-lambda * dt));
}

function dampAngle(cur: number, target: number, lambda: number, dt: number): number {
  return lerpAngle(cur, target, 1 - Math.exp(-lambda * dt));
}

function dampEuler(cur: Vec3Euler, target: Vec3Euler, lambda: number, dt: number): void {
  const f = 1 - Math.exp(-lambda * dt);
  cur.x += (target.x - cur.x) * f;
  cur.y = lerpAngle(cur.y, target.y, f);
  cur.z += (target.z - cur.z) * f;
}

function createZeroEuler(): Vec3Euler {
  return { x: 0, y: 0, z: 0 };
}

function createNeutralPose(): PlayerPose {
  return {
    hipsPos: { x: 0, y: 0.90, z: 0 },
    hipsRot: createZeroEuler(),
    spineRot: createZeroEuler(),
    chestRot: createZeroEuler(),
    neckRot: createZeroEuler(),
    headRot: createZeroEuler(),
    lShoulder: createZeroEuler(),
    lElbow: { x: 0.25, y: 0, z: 0 },
    lForearmY: 0,
    lWrist: createZeroEuler(),
    rShoulder: createZeroEuler(),
    rElbow: { x: 0.25, y: 0, z: 0 },
    rForearmY: 0,
    rWrist: createZeroEuler(),
    lHip: createZeroEuler(),
    lKnee: { x: -0.18, y: 0, z: 0 },
    lAnkle: createZeroEuler(),
    rHip: createZeroEuler(),
    rKnee: { x: -0.18, y: 0, z: 0 },
    rAnkle: createZeroEuler(),
    headbandTailPitch: 0.24,
    headbandTailRoll: 0,
    shortsFlutter: 0,
    isGroundedPose: true,
    ballControl: 'dribble',
    dribbleHand: 'right',
    dribbleContactWeight: 1,
    ballLocalPos: { x: 0.28, y: 0.78, z: -0.25 },
    ballSquash: 0,
  };
}

/**
 * Enforces anatomical joint constraints on every frame so knees never hyperextend
 * forward (> -0.02) and elbows never bend backward (< 0.04).
 */
function enforceAnatomyLimits(p: PlayerPose): void {
  p.lKnee.x = clamp(p.lKnee.x, -2.35, -0.02);
  p.rKnee.x = clamp(p.rKnee.x, -2.35, -0.02);
  p.lElbow.x = clamp(p.lElbow.x, 0.04, 2.55);
  p.rElbow.x = clamp(p.rElbow.x, 0.04, 2.55);
}

/**
 * Places both feet flush on court level (sole y = 0, ankle y = 0.080) using Two-Bone Leg IK.
 */
function applyGroundedLegsIK(
  p: PlayerPose,
  leftFootOffset: { x: number; z: number; pitch?: number },
  rightFootOffset: { x: number; z: number; pitch?: number },
): void {
  const hipWorldY = p.hipsPos.y - 0.02;
  const ankleTargetRelHipY = RIG_LIMB_LENGTHS.SOLE_OFFSET - hipWorldY;

  const lIk = solveLegTwoBoneIK(
    {
      x: leftFootOffset.x,
      y: ankleTargetRelHipY,
      z: leftFootOffset.z,
    },
    { footPitchOffset: leftFootOffset.pitch ?? 0 },
  );
  p.lHip = { x: lIk.hipX, y: 0.05, z: lIk.hipZ };
  p.lKnee = { x: Math.min(-0.04, lIk.kneeX), y: 0, z: 0 };
  p.lAnkle = { x: lIk.ankleX, y: 0, z: lIk.ankleZ };

  const rIk = solveLegTwoBoneIK(
    {
      x: rightFootOffset.x,
      y: ankleTargetRelHipY,
      z: rightFootOffset.z,
    },
    { footPitchOffset: rightFootOffset.pitch ?? 0 },
  );
  p.rHip = { x: rIk.hipX, y: -0.05, z: rIk.hipZ };
  p.rKnee = { x: Math.min(-0.04, rIk.kneeX), y: 0, z: 0 };
  p.rAnkle = { x: rIk.ankleX, y: 0, z: rIk.ankleZ };
}

/**
 * Solves Two-Bone Arm IK for the dribbling hand so the open palm (+Z) stays
 * directly above the basketball during dribble, crossovers, and between-the-legs.
 */
function applyDribbleArmIK(
  p: PlayerPose,
  side: -1 | 1,
  ballLocal: Vec3,
  elbowFlare = 0.16,
  handTopHeightBias = 0.145,
): void {
  const totalPitch = p.spineRot.x + p.chestRot.x;
  const shoulderWorldX = p.hipsPos.x + side * 0.214;
  const shoulderWorldY = p.hipsPos.y + 0.085 + 0.135 + 0.258 * Math.cos(totalPitch);
  const shoulderWorldZ = p.hipsPos.z - Math.sin(totalPitch) * 0.36;

  // Wrist target stays above ball top so palmAnchor (+0.122 on palm face) contacts ball cleanly
  const minWristY = Math.max(ballLocal.y + handTopHeightBias, shoulderWorldY - 0.44);
  const targetRelShoulder: Vec3 = {
    x: ballLocal.x - shoulderWorldX,
    y: Math.min(shoulderWorldY + 0.18, minWristY) - shoulderWorldY,
    z: ballLocal.z + 0.035 - shoulderWorldZ,
  };

  const ik = solveArmTwoBoneIK(targetRelShoulder, side, { elbowFlare });
  if (side === 1) {
    p.rShoulder = { x: ik.shoulderX, y: 0, z: ik.shoulderZ };
    p.rElbow = { x: Math.max(0.12, ik.elbowX), y: 0, z: 0 };
    p.rForearmY = 0;
  } else {
    p.lShoulder = { x: ik.shoulderX, y: 0, z: ik.shoulderZ };
    p.lElbow = { x: Math.max(0.12, ik.elbowX), y: 0, z: 0 };
    p.lForearmY = 0;
  }
}

export function computeFacingYaw(from: Vec3, to: Vec3): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return Math.atan2(-dx, -dz);
}

export function estimateJumpReleasePos(
  playerPos: Vec3,
  facingYaw: number,
  isFadeaway = false,
): Vec3 {
  const localX = isFadeaway ? 0.11 : 0.12;
  const localY = isFadeaway ? 2.24 : 2.27;
  const localZ = isFadeaway ? -0.14 : -0.40;

  const sinY = Math.sin(facingYaw);
  const cosY = Math.cos(facingYaw);
  return {
    x: playerPos.x + cosY * localX + sinY * localZ,
    y: playerPos.y + localY,
    z: playerPos.z - sinY * localX + cosY * localZ,
  };
}

export class PlayerAnimator {
  private state: PlayerAnimState = 'IDLE_DRIBBLE';
  private stateTime = 0;
  private gaitDistance = 0;
  private gaitPhase = 0;
  private dribblePhase = 0;
  private prevDribblePhase = 0;
  private activeHand: 'right' | 'left' = 'right';
  private dunkStyle: DunkStyle = 'tomahawk';
  private dunkCount = 0;
  private styleWindowTimer = 0;
  private stepBackFadeTimer = 0;
  private aimStrength = 0.5;
  private squashTimer = 0;
  private strideStepToggle = 0;

  private hasReleasedThisShot = false;
  private takeoffFired = false;
  private landingFired = false;
  private dunkSlamFired = false;
  private dunkLandFired = false;
  private fintSqueakFired = false;
  private fintBounceFired = false;
  private hardCutSqueakFired = false;

  private playerPos: Vec3;
  private facingYaw: number;
  private rimPos: Vec3;

  private actionStartPos: Vec3 = { x: 0, y: 0, z: 0 };
  private actionEndPos: Vec3 = { x: 0, y: 0, z: 0 };
  private actionBaseYaw = 0;
  private spinDirection = 1;
  private behindBackSideSign = 1;

  // Secondary spring motion state (headband tails + shorts flare)
  private tailPitchSpring: Spring1DState = { value: 0.24, velocity: 0 };
  private tailRollSpring: Spring1DState = { value: 0, velocity: 0 };
  private shortsFlutterSpring: Spring1DState = { value: 0, velocity: 0 };
  private prevHipsY = 0.90;

  private pose: PlayerPose = createNeutralPose();

  constructor(initialPos: Vec3, rimPos: Vec3) {
    this.playerPos = { x: initialPos.x, y: 0, z: initialPos.z };
    this.rimPos = { ...rimPos };
    this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
  }

  public isMovementLocked(): boolean {
    return (
      this.state === 'CROSSOVER' ||
      this.state === 'BEHIND_THE_BACK' ||
      this.state === 'BETWEEN_THE_LEGS' ||
      this.state === 'STEP_BACK' ||
      this.state === 'SPIN_MOVE' ||
      this.state === 'PUMP_FAKE' ||
      this.state === 'JUMP_SHOT' ||
      this.state === 'FADEAWAY' ||
      this.state === 'LAYUP' ||
      this.state === 'DUNK' ||
      this.state === 'RIM_HANG' ||
      this.state === 'DUNK_LAND' ||
      this.state === 'CATCH_REBOUND' ||
      this.state === 'DEF_REACH' ||
      this.state === 'DEF_CONTEST' ||
      this.state === 'DEF_BLOCK' ||
      this.state === 'ANKLE_BROKEN'
    );
  }

  public isInShotOrFinish(): boolean {
    return (
      this.state === 'JUMP_SHOT' ||
      this.state === 'FADEAWAY' ||
      this.state === 'LAYUP' ||
      this.state === 'DUNK' ||
      this.state === 'RIM_HANG' ||
      this.state === 'DUNK_LAND'
    );
  }

  public getSnapshot(): AnimatorSnapshot {
    return {
      state: this.state,
      stateTime: this.stateTime,
      activeHand: this.activeHand,
      dunkStyle: this.dunkStyle,
      crossoverStyleActive: this.styleWindowTimer > 0,
      stepBackFadeReady: this.stepBackFadeTimer > 0,
      playerPos: { ...this.playerPos },
      facingYaw: this.facingYaw,
      isMovementLocked: this.isMovementLocked(),
    };
  }

  public getPose(): PlayerPose {
    return this.pose;
  }

  public isStyleBonusActive(): boolean {
    return this.styleWindowTimer > 0;
  }

  public consumeStyleBonus(): boolean {
    if (this.styleWindowTimer > 0) {
      this.styleWindowTimer = 0;
      return true;
    }
    return false;
  }

  public resetAtPosition(pos: Vec3, initialState: PlayerAnimState = 'IDLE_DRIBBLE'): void {
    this.playerPos = { x: pos.x, y: 0, z: pos.z };
    this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
    this.state = initialState;
    this.stateTime = 0;
    this.gaitDistance = 0;
    this.gaitPhase = 0;
    this.dribblePhase = 0;
    this.prevDribblePhase = 0;
    this.styleWindowTimer = 0;
    this.stepBackFadeTimer = 0;
    this.squashTimer = 0;
    this.hasReleasedThisShot = false;
    this.takeoffFired = false;
    this.landingFired = false;
    this.dunkSlamFired = false;
    this.dunkLandFired = false;
    this.tailPitchSpring = { value: 0.24, velocity: 0 };
    this.tailRollSpring = { value: 0, velocity: 0 };
    this.shortsFlutterSpring = { value: 0, velocity: 0 };
    this.prevHipsY = 0.90;
  }

  public setFacingYawImmediate(yaw: number): void {
    this.facingYaw = yaw;
  }

  public triggerFint(kind: FintKind, worldMoveX = 0, worldMoveZ = 0): boolean {
    if (this.isMovementLocked() || this.state === 'HOLD_AIM') {
      return false;
    }

    this.activeHand = this.activeHand === 'right' ? 'left' : 'right';
    this.fintSqueakFired = false;
    this.fintBounceFired = false;
    this.styleWindowTimer = 2.8;
    this.actionStartPos = { ...this.playerPos };
    this.actionBaseYaw = computeFacingYaw(this.playerPos, this.rimPos);

    if (kind === 'crossover') {
      this.state = 'CROSSOVER';
      this.stateTime = 0;
      return true;
    }

    if (kind === 'between_the_legs') {
      const mLen = Math.hypot(worldMoveX, worldMoveZ) || 1;
      const dx = worldMoveX / mLen;
      const dz = worldMoveZ / mLen;
      this.actionEndPos = resolveCourtCollisions({
        x: this.playerPos.x + dx * 0.72,
        y: 0,
        z: this.playerPos.z + dz * 0.72,
      });
      this.state = 'BETWEEN_THE_LEGS';
      this.stateTime = 0;
      return true;
    }

    if (kind === 'behind_the_back') {
      const mLen = Math.hypot(worldMoveX, worldMoveZ) || 1;
      const dx = worldMoveX / mLen;
      const dz = worldMoveZ / mLen;
      this.actionEndPos = resolveCourtCollisions({
        x: this.playerPos.x + dx * 0.92,
        y: 0,
        z: this.playerPos.z + dz * 0.92,
      });
      this.behindBackSideSign = this.activeHand === 'right' ? 1 : -1;
      this.state = 'BEHIND_THE_BACK';
      this.stateTime = 0;
      return true;
    }

    if (kind === 'step_back') {
      const toRimX = this.rimPos.x - this.playerPos.x;
      const toRimZ = this.rimPos.z - this.playerPos.z;
      const d = Math.hypot(toRimX, toRimZ) || 1;
      this.actionEndPos = resolveCourtCollisions({
        x: this.playerPos.x - (toRimX / d) * 1.18,
        y: 0,
        z: this.playerPos.z - (toRimZ / d) * 1.18,
      });
      this.stepBackFadeTimer = 2.2;
      this.state = 'STEP_BACK';
      this.stateTime = 0;
      return true;
    }

    const toRimX = this.rimPos.x - this.playerPos.x;
    const toRimZ = this.rimPos.z - this.playerPos.z;
    const d = Math.hypot(toRimX, toRimZ) || 1;
    const mLen = Math.hypot(worldMoveX, worldMoveZ);
    const dirX = mLen > 0.2 ? worldMoveX / mLen : toRimX / d;
    const dirZ = mLen > 0.2 ? worldMoveZ / mLen : toRimZ / d;
    this.actionEndPos = resolveCourtCollisions({
      x: this.playerPos.x + dirX * 1.32,
      y: 0,
      z: this.playerPos.z + dirZ * 1.32,
    });
    this.spinDirection = this.activeHand === 'right' ? 1 : -1;
    this.state = 'SPIN_MOVE';
    this.stateTime = 0;
    return true;
  }

  public triggerPumpFake(): boolean {
    if (this.isMovementLocked()) return false;
    this.state = 'PUMP_FAKE';
    this.stateTime = 0;
    return true;
  }

  public beginHoldAim(strength = 0.5): void {
    if (this.isMovementLocked()) return;
    this.aimStrength = clamp01(strength);
    if (this.state !== 'HOLD_AIM') {
      this.state = 'HOLD_AIM';
      this.stateTime = 0;
    }
  }

  public updateAim(strength: number): void {
    this.aimStrength = clamp01(strength);
  }

  public cancelHoldAim(): void {
    if (this.state === 'HOLD_AIM') {
      this.state = 'IDLE_DRIBBLE';
      this.stateTime = 0;
    }
  }

  public triggerShot(forceFadeaway = false): boolean {
    if (this.isMovementLocked()) return false;
    const useFadeaway = forceFadeaway || this.stepBackFadeTimer > 0;
    this.stepBackFadeTimer = 0;
    this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
    this.state = useFadeaway ? 'FADEAWAY' : 'JUMP_SHOT';
    this.stateTime = 0;
    this.hasReleasedThisShot = false;
    this.takeoffFired = false;
    this.landingFired = false;
    return true;
  }

  public triggerLayup(): boolean {
    if (this.isMovementLocked()) return false;
    this.stepBackFadeTimer = 0;
    this.actionStartPos = { ...this.playerPos };
    const toRimX = this.rimPos.x - this.playerPos.x;
    const toRimZ = this.rimPos.z - this.playerPos.z;
    const d = Math.hypot(toRimX, toRimZ) || 1;
    const stopDist = Math.max(0.42, d - 1.35);
    const travel = Math.min(1.45, Math.max(0.4, d - stopDist));
    this.actionEndPos = resolveCourtCollisions({
      x: this.playerPos.x + (toRimX / d) * travel,
      y: 0,
      z: this.playerPos.z + (toRimZ / d) * travel,
    });
    this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
    this.state = 'LAYUP';
    this.stateTime = 0;
    this.hasReleasedThisShot = false;
    this.takeoffFired = false;
    this.landingFired = false;
    return true;
  }

  public triggerDunk(preferredStyle?: DunkStyle): boolean {
    if (this.isMovementLocked()) return false;
    this.stepBackFadeTimer = 0;
    this.actionStartPos = { ...this.playerPos };
    // Finish directly in front of the front rim edge (z = -5.25 + 0.43 = -4.82)
    this.actionEndPos = {
      x: Math.max(-0.16, Math.min(0.16, this.playerPos.x * 0.18)),
      y: 0,
      z: this.rimPos.z + 0.43,
    };
    this.dunkStyle = preferredStyle ?? (this.dunkCount % 2 === 0 ? 'tomahawk' : 'two_hand');
    this.dunkCount += 1;
    this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
    this.state = 'DUNK';
    this.stateTime = 0;
    this.takeoffFired = false;
    this.dunkSlamFired = false;
    this.dunkLandFired = false;
    return true;
  }

  public triggerCatchRebound(): void {
    if (this.isInShotOrFinish()) return;
    this.state = 'CATCH_REBOUND';
    this.stateTime = 0;
  }

  public triggerReaction(kind: 'make' | 'swish' | 'miss' | 'on_fire'): void {
    if (this.isMovementLocked() || this.state === 'HOLD_AIM') return;
    if (kind === 'on_fire') this.state = 'ON_FIRE_POSE';
    else if (kind === 'swish') this.state = 'REACT_SWISH';
    else if (kind === 'make') this.state = 'REACT_MAKE';
    else this.state = 'REACT_MISS';
    this.stateTime = 0;
  }

  public triggerDefReach(): boolean {
    if (this.isMovementLocked()) return false;
    this.state = 'DEF_REACH';
    this.stateTime = 0;
    this.fintSqueakFired = false;
    return true;
  }

  public triggerDefContest(): boolean {
    if (this.state === 'ANKLE_BROKEN' || this.state === 'DEF_BLOCK' || this.state === 'DEF_CONTEST') {
      return false;
    }
    this.state = 'DEF_CONTEST';
    this.stateTime = 0;
    this.takeoffFired = false;
    this.landingFired = false;
    return true;
  }

  public triggerDefBlock(): boolean {
    if (this.state === 'ANKLE_BROKEN' || this.state === 'DEF_BLOCK') {
      return false;
    }
    this.state = 'DEF_BLOCK';
    this.stateTime = 0;
    this.takeoffFired = false;
    this.landingFired = false;
    return true;
  }

  public triggerAnkleBroken(): boolean {
    if (this.isInShotOrFinish() || this.state === 'DEF_BLOCK' || this.state === 'DEF_CONTEST') {
      return false;
    }
    this.state = 'ANKLE_BROKEN';
    this.stateTime = 0;
    this.fintSqueakFired = false;
    this.landingFired = false;
    return true;
  }

  public step(dtRaw: number, loco: LocomotionSync): AnimatorEvents {
    const dt = Math.min(0.05, Math.max(0.0001, dtRaw));
    const events: AnimatorEvents = {
      release: false,
      releaseKind: 'jump',
      dunkSlam: false,
      dunkStyle: this.dunkStyle,
      dunkLand: false,
      dribbleBounce: false,
      dribbleIntensity: 0.5,
      shoeSqueak: false,
      jumpTakeoff: false,
      landDust: false,
      strideDust: false,
    };

    if (this.styleWindowTimer > 0) {
      this.styleWindowTimer = Math.max(0, this.styleWindowTimer - dt);
    }
    if (this.stepBackFadeTimer > 0) {
      this.stepBackFadeTimer = Math.max(0, this.stepBackFadeTimer - dt);
    }
    if (this.squashTimer > 0) {
      this.squashTimer = Math.max(0, this.squashTimer - dt);
    }

    this.stateTime += dt;

    // 1. Sync free locomotion states when NOT locked in authored move
    if (!this.isMovementLocked() && this.state !== 'HOLD_AIM') {
      this.playerPos.x = loco.worldPos.x;
      this.playerPos.z = loco.worldPos.z;
      this.facingYaw = loco.facingYaw;

      const isReaction =
        this.state === 'REACT_MAKE' ||
        this.state === 'REACT_SWISH' ||
        this.state === 'REACT_MISS' ||
        this.state === 'ON_FIRE_POSE';

      if (isReaction && loco.moveTier !== 'idle') {
        this.state = loco.hasBall ? 'WALK_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }

      if (!isReaction) {
        if (loco.isDefending) {
          this.state = loco.isDefensiveSlide || loco.speed > 0.35 ? 'DEF_SLIDE' : 'DEF_STANCE';
        } else if (!loco.hasBall) {
          this.state = 'OFF_BALL_RUN';
        } else if (loco.isHardCut) {
          if (this.state !== 'HARD_CUT') {
            this.state = 'HARD_CUT';
            this.stateTime = 0;
            this.hardCutSqueakFired = false;
          }
        } else if (loco.moveTier === 'sprint') {
          this.state = 'SPRINT_DRIBBLE';
        } else if (loco.moveTier === 'jog') {
          this.state = 'JOG_DRIBBLE';
        } else if (loco.moveTier === 'walk') {
          this.state = 'WALK_DRIBBLE';
        } else {
          this.state = 'IDLE_DRIBBLE';
        }
      }
    }

    // 2. State-specific timelines & events
    if (
      this.state === 'IDLE_DRIBBLE' ||
      this.state === 'WALK_DRIBBLE' ||
      this.state === 'JOG_DRIBBLE' ||
      this.state === 'SPRINT_DRIBBLE'
    ) {
      if (this.state !== 'IDLE_DRIBBLE' && loco.speed > 0.05) {
        this.gaitDistance += loco.speed * dt;
        // True 2-step cycle distance matched to stride amplitude (prevents moonwalk/skating)
        const cycleDist = lerp(1.22, 2.28, clamp01((loco.speed - 2.0) / 4.8));
        this.gaitPhase = (this.gaitPhase + (loco.speed / cycleDist) * Math.PI * 2 * dt) % (Math.PI * 2);
        const stepIdx = Math.floor(this.gaitDistance / (cycleDist * 0.5));
        if (stepIdx > this.strideStepToggle && this.state === 'SPRINT_DRIBBLE') {
          this.strideStepToggle = stepIdx;
          events.strideDust = true;
        }
      }
      const freq =
        this.state === 'SPRINT_DRIBBLE'
          ? 3.1
          : this.state === 'JOG_DRIBBLE'
            ? 2.4
            : this.state === 'WALK_DRIBBLE'
              ? 1.75
              : 1.55;
      this.dribblePhase = (this.dribblePhase + dt * freq) % 1;
      if (
        loco.hasBall &&
        ((this.prevDribblePhase < 0.44 && this.dribblePhase >= 0.44) ||
          (this.prevDribblePhase > this.dribblePhase && this.dribblePhase >= 0.44))
      ) {
        events.dribbleBounce = true;
        events.dribbleIntensity =
          this.state === 'SPRINT_DRIBBLE'
            ? 0.80
            : this.state === 'JOG_DRIBBLE'
              ? 0.62
              : this.state === 'WALK_DRIBBLE'
                ? 0.44
                : 0.48;
        this.squashTimer = 0.045;
      }
      this.prevDribblePhase = this.dribblePhase;
    } else if (this.state === 'OFF_BALL_RUN') {
      if (loco.speed > 0.05) {
        this.gaitDistance += loco.speed * dt;
        const cycleDist = lerp(1.22, 2.28, clamp01((loco.speed - 2.0) / 4.8));
        this.gaitPhase = (this.gaitPhase + (loco.speed / cycleDist) * Math.PI * 2 * dt) % (Math.PI * 2);
        if (loco.moveTier === 'sprint') {
          const stepIdx = Math.floor(this.gaitDistance / (cycleDist * 0.5));
          if (stepIdx > this.strideStepToggle) {
            this.strideStepToggle = stepIdx;
            events.strideDust = true;
          }
        }
      }
    } else if (this.state === 'DEF_STANCE' || this.state === 'DEF_SLIDE') {
      if (this.state === 'DEF_SLIDE' && loco.speed > 0.2) {
        this.gaitDistance += loco.speed * dt;
        const shuffleCycle = 1.05;
        this.gaitPhase = (this.gaitPhase + (loco.speed / shuffleCycle) * Math.PI * 2 * dt) % (Math.PI * 2);
        const stepIdx = Math.floor(this.gaitDistance / (shuffleCycle * 0.5));
        if (stepIdx > this.strideStepToggle && loco.speed > 2.4) {
          this.strideStepToggle = stepIdx;
          events.strideDust = true;
        }
      }
    } else if (this.state === 'HARD_CUT') {
      if (!this.hardCutSqueakFired && this.stateTime >= 0.02) {
        this.hardCutSqueakFired = true;
        events.shoeSqueak = true;
        events.landDust = true;
      }
      if (!loco.isHardCut && this.stateTime >= 0.22) {
        this.state = loco.hasBall ? 'JOG_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'HOLD_AIM') {
      this.playerPos.x = loco.worldPos.x;
      this.playerPos.z = loco.worldPos.z;
      const rimYaw = computeFacingYaw(this.playerPos, this.rimPos);
      this.facingYaw = lerpAngle(this.facingYaw, rimYaw, 1 - Math.exp(-18 * dt));
    } else if (this.state === 'CROSSOVER') {
      if (!this.fintSqueakFired && this.stateTime >= 0.06) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
      }
      if (!this.fintBounceFired && this.stateTime >= 0.19) {
        this.fintBounceFired = true;
        events.dribbleBounce = true;
        events.dribbleIntensity = 0.78;
        this.squashTimer = 0.045;
      }
      if (this.stateTime >= CROSSOVER_DURATION) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'BETWEEN_THE_LEGS') {
      const t = clamp01(this.stateTime / BETWEEN_LEGS_DURATION);
      const ease = easeOutCubic(t);
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, ease);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, ease);
      this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
      if (!this.fintSqueakFired && this.stateTime >= 0.06) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
        events.strideDust = true;
      }
      if (!this.fintBounceFired && this.stateTime >= 0.21) {
        this.fintBounceFired = true;
        events.dribbleBounce = true;
        events.dribbleIntensity = 0.80;
        this.squashTimer = 0.045;
      }
      if (t >= 1) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'BEHIND_THE_BACK') {
      const t = clamp01(this.stateTime / BEHIND_BACK_DURATION);
      const ease = 1 - Math.pow(1 - t, 2);
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, ease);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, ease);
      this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
      if (!this.fintSqueakFired && this.stateTime >= 0.06) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
        events.strideDust = true;
      }
      if (!this.fintBounceFired && this.stateTime >= 0.24) {
        this.fintBounceFired = true;
        events.dribbleBounce = true;
        events.dribbleIntensity = 0.82;
        this.squashTimer = 0.045;
      }
      if (t >= 1) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'STEP_BACK') {
      const t = clamp01(this.stateTime / STEP_BACK_DURATION);
      const ease = 1 - Math.pow(1 - t, 2.2);
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, ease);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, ease);
      this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
      if (!this.fintSqueakFired && this.stateTime >= 0.05) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
        events.landDust = true;
      }
      if (!this.fintBounceFired && this.stateTime >= 0.26) {
        this.fintBounceFired = true;
        events.dribbleBounce = true;
        events.dribbleIntensity = 0.72;
      }
      if (t >= 1) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'SPIN_MOVE') {
      const t = clamp01(this.stateTime / SPIN_MOVE_DURATION);
      const ease = easeInOutCubic(t);
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, ease);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, ease);
      this.facingYaw = this.actionBaseYaw + this.spinDirection * Math.PI * 2 * ease;
      if (!this.fintSqueakFired && this.stateTime >= 0.08) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
        events.strideDust = true;
      }
      if (!this.fintBounceFired && this.stateTime >= 0.34) {
        this.fintBounceFired = true;
        events.dribbleBounce = true;
        events.dribbleIntensity = 0.75;
      }
      if (t >= 1) {
        this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'PUMP_FAKE') {
      if (this.stateTime >= PUMP_FAKE_DURATION) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (this.state === 'JUMP_SHOT' || this.state === 'FADEAWAY') {
      const isFade = this.state === 'FADEAWAY';
      const relTime = isFade ? RELEASE_TIME_FADEAWAY : RELEASE_TIME_JUMP;
      const dur = isFade ? FADEAWAY_DURATION : JUMP_DURATION;

      if (!this.takeoffFired && this.stateTime >= 0.04) {
        this.takeoffFired = true;
        events.jumpTakeoff = true;
      }
      if (!this.hasReleasedThisShot && this.stateTime >= relTime) {
        this.hasReleasedThisShot = true;
        events.release = true;
        events.releaseKind = isFade ? 'fadeaway' : 'jump';
      }
      if (!this.landingFired && this.stateTime >= 0.49) {
        this.landingFired = true;
        events.shoeSqueak = true;
        events.landDust = true;
      }
      if (this.stateTime >= dur) {
        this.state = loco.hasBall ? 'IDLE_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'LAYUP') {
      const t = clamp01(this.stateTime / LAYUP_DURATION);
      const moveT = easeOutCubic(clamp01(this.stateTime / 0.56));
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, moveT);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, moveT);
      this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);

      if (!this.takeoffFired && this.stateTime >= 0.14) {
        this.takeoffFired = true;
        events.jumpTakeoff = true;
      }
      if (!this.hasReleasedThisShot && this.stateTime >= RELEASE_TIME_LAYUP) {
        this.hasReleasedThisShot = true;
        events.release = true;
        events.releaseKind = 'layup';
      }
      if (!this.landingFired && this.stateTime >= 0.56) {
        this.landingFired = true;
        events.shoeSqueak = true;
        events.landDust = true;
      }
      if (t >= 1) {
        this.state = loco.hasBall ? 'IDLE_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'DUNK') {
      const t = clamp01(this.stateTime / DUNK_DURATION);
      const moveEase = 1 - Math.pow(1 - t, 1.85);
      this.playerPos.x = lerp(this.actionStartPos.x, this.actionEndPos.x, moveEase);
      this.playerPos.z = lerp(this.actionStartPos.z, this.actionEndPos.z, moveEase);
      this.facingYaw = computeFacingYaw(this.playerPos, this.rimPos);

      if (!this.takeoffFired && this.stateTime >= 0.05) {
        this.takeoffFired = true;
        events.jumpTakeoff = true;
        events.strideDust = true;
      }
      if (!this.dunkSlamFired && this.stateTime >= DUNK_SLAM_TIME) {
        this.dunkSlamFired = true;
        events.dunkSlam = true;
      }
      if (this.stateTime >= DUNK_DURATION) {
        this.state = 'RIM_HANG';
        this.stateTime = 0;
      }
    } else if (this.state === 'RIM_HANG') {
      if (this.stateTime >= RIM_HANG_DURATION) {
        this.state = 'DUNK_LAND';
        this.stateTime = 0;
        this.dunkLandFired = false;
      }
    } else if (this.state === 'DUNK_LAND') {
      if (!this.dunkLandFired && this.stateTime >= 0.16) {
        this.dunkLandFired = true;
        events.dunkLand = true;
        events.landDust = true;
        events.shoeSqueak = true;
      }
      if (this.stateTime >= DUNK_LAND_DURATION) {
        this.state = loco.hasBall ? 'IDLE_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'CATCH_REBOUND') {
      if (this.stateTime >= CATCH_REBOUND_DURATION) {
        this.state = 'IDLE_DRIBBLE';
        this.stateTime = 0;
      }
    } else if (
      this.state === 'REACT_MAKE' ||
      this.state === 'REACT_SWISH' ||
      this.state === 'REACT_MISS' ||
      this.state === 'ON_FIRE_POSE'
    ) {
      const dur = this.state === 'ON_FIRE_POSE' ? 0.95 : 0.72;
      if (this.stateTime >= dur) {
        this.state = loco.isDefending ? 'DEF_STANCE' : loco.hasBall ? 'IDLE_DRIBBLE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'DEF_REACH') {
      this.playerPos.x = loco.worldPos.x;
      this.playerPos.z = loco.worldPos.z;
      this.facingYaw = loco.facingYaw;
      if (!this.fintSqueakFired && this.stateTime >= 0.04) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
      }
      if (this.stateTime >= DEF_REACH_DURATION) {
        this.state = loco.isDefending ? 'DEF_STANCE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'DEF_CONTEST' || this.state === 'DEF_BLOCK') {
      const isBlock = this.state === 'DEF_BLOCK';
      const dur = isBlock ? DEF_BLOCK_DURATION : DEF_CONTEST_DURATION;
      this.playerPos.x = loco.worldPos.x;
      this.playerPos.z = loco.worldPos.z;
      this.facingYaw = loco.facingYaw;
      if (!this.takeoffFired && this.stateTime >= 0.07) {
        this.takeoffFired = true;
        events.jumpTakeoff = true;
      }
      if (!this.landingFired && this.stateTime >= dur - 0.14) {
        this.landingFired = true;
        events.landDust = true;
        events.shoeSqueak = true;
      }
      if (this.stateTime >= dur) {
        this.state = loco.isDefending ? 'DEF_STANCE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    } else if (this.state === 'ANKLE_BROKEN') {
      this.playerPos.x = loco.worldPos.x;
      this.playerPos.z = loco.worldPos.z;
      if (!this.fintSqueakFired && this.stateTime >= 0.03) {
        this.fintSqueakFired = true;
        events.shoeSqueak = true;
        events.strideDust = true;
      }
      if (!this.landingFired && this.stateTime >= 0.34) {
        this.landingFired = true;
        events.landDust = true;
      }
      if (this.stateTime >= ANKLE_BROKEN_DURATION) {
        this.state = loco.isDefending ? 'DEF_STANCE' : 'OFF_BALL_RUN';
        this.stateTime = 0;
      }
    }

    // 3. Compute & smoothly damp pose with shortest-angle blending & anatomy clamps
    const target = this.computeTargetPose(loco);
    enforceAnatomyLimits(target);

    const blendSpeed =
      this.state === 'DUNK' ||
      this.state === 'RIM_HANG' ||
      this.state === 'DUNK_LAND' ||
      this.state === 'JUMP_SHOT' ||
      this.state === 'FADEAWAY' ||
      this.state === 'LAYUP' ||
      this.state === 'STEP_BACK' ||
      this.state === 'PUMP_FAKE' ||
      this.state === 'CROSSOVER' ||
      this.state === 'BETWEEN_THE_LEGS' ||
      this.state === 'DEF_BLOCK' ||
      this.state === 'DEF_CONTEST' ||
      this.state === 'DEF_REACH'
        ? 30
        : this.state === 'SPRINT_DRIBBLE' || this.state === 'HARD_CUT' || this.state === 'DEF_SLIDE'
          ? 24
          : 18;

    const verticalBlendSpeed =
      this.state === 'DUNK' ||
      this.state === 'RIM_HANG' ||
      this.state === 'DUNK_LAND' ||
      this.state === 'JUMP_SHOT' ||
      this.state === 'FADEAWAY' ||
      this.state === 'LAYUP' ||
      this.state === 'STEP_BACK' ||
      this.state === 'DEF_BLOCK' ||
      this.state === 'DEF_CONTEST' ||
      this.state === 'ANKLE_BROKEN'
        ? 56
        : blendSpeed;

    this.pose.hipsPos.x = dampVal(this.pose.hipsPos.x, target.hipsPos.x, blendSpeed, dt);
    this.pose.hipsPos.y = dampVal(this.pose.hipsPos.y, target.hipsPos.y, verticalBlendSpeed, dt);
    this.pose.hipsPos.z = dampVal(this.pose.hipsPos.z, target.hipsPos.z, blendSpeed, dt);

    dampEuler(this.pose.hipsRot, target.hipsRot, blendSpeed, dt);
    dampEuler(this.pose.spineRot, target.spineRot, blendSpeed, dt);
    dampEuler(this.pose.chestRot, target.chestRot, blendSpeed, dt);
    dampEuler(this.pose.neckRot, target.neckRot, blendSpeed, dt);
    dampEuler(this.pose.headRot, target.headRot, blendSpeed, dt);

    dampEuler(this.pose.lShoulder, target.lShoulder, blendSpeed, dt);
    dampEuler(this.pose.lElbow, target.lElbow, blendSpeed, dt);
    this.pose.lForearmY = dampAngle(this.pose.lForearmY, target.lForearmY, blendSpeed, dt);
    dampEuler(this.pose.lWrist, target.lWrist, blendSpeed, dt);

    dampEuler(this.pose.rShoulder, target.rShoulder, blendSpeed, dt);
    dampEuler(this.pose.rElbow, target.rElbow, blendSpeed, dt);
    this.pose.rForearmY = dampAngle(this.pose.rForearmY, target.rForearmY, blendSpeed, dt);
    dampEuler(this.pose.rWrist, target.rWrist, blendSpeed, dt);

    dampEuler(this.pose.lHip, target.lHip, blendSpeed, dt);
    dampEuler(this.pose.lKnee, target.lKnee, blendSpeed, dt);
    dampEuler(this.pose.lAnkle, target.lAnkle, blendSpeed, dt);
    dampEuler(this.pose.rHip, target.rHip, blendSpeed, dt);
    dampEuler(this.pose.rKnee, target.rKnee, blendSpeed, dt);
    dampEuler(this.pose.rAnkle, target.rAnkle, blendSpeed, dt);

    enforceAnatomyLimits(this.pose);

    // 4. Secondary Spring Motion for headband tails & shorts hem flutter
    const hipsVy = (this.pose.hipsPos.y - this.prevHipsY) / dt;
    this.prevHipsY = this.pose.hipsPos.y;
    const speedFactor = clamp01(loco.speed / 6.5);
    const tailPitchTarget =
      0.24 + speedFactor * 0.58 + clamp(-hipsVy * 0.18, -0.4, 0.45);
    const tailRollTarget =
      (loco.isHardCut ? (this.activeHand === 'right' ? 0.35 : -0.35) : 0) +
      Math.sin(this.gaitPhase) * 0.14 * speedFactor;
    const shortsTarget = speedFactor * 0.048 + Math.max(0, Math.abs(hipsVy) * 0.014);

    this.pose.headbandTailPitch = stepSpring1D(this.tailPitchSpring, tailPitchTarget, 125, 11, dt);
    this.pose.headbandTailRoll = stepSpring1D(this.tailRollSpring, tailRollTarget, 120, 10, dt);
    this.pose.shortsFlutter = clamp01(
      stepSpring1D(this.shortsFlutterSpring, shortsTarget, 140, 14, dt),
    );
    this.pose.isGroundedPose = target.isGroundedPose;

    this.pose.ballControl = target.ballControl;
    this.pose.dribbleHand = target.dribbleHand;
    this.pose.dribbleContactWeight = dampVal(
      this.pose.dribbleContactWeight,
      target.dribbleContactWeight,
      34,
      dt,
    );
    this.pose.ballLocalPos.x = dampVal(this.pose.ballLocalPos.x, target.ballLocalPos.x, 42, dt);
    this.pose.ballLocalPos.y = dampVal(this.pose.ballLocalPos.y, target.ballLocalPos.y, 42, dt);
    this.pose.ballLocalPos.z = dampVal(this.pose.ballLocalPos.z, target.ballLocalPos.z, 42, dt);
    this.pose.ballSquash = this.squashTimer > 0 ? this.squashTimer / 0.045 : 0;

    return events;
  }

  private computeTargetPose(loco: LocomotionSync): PlayerPose {
    const p = createNeutralPose();
    const handSign: -1 | 1 = this.activeHand === 'right' ? 1 : -1;
    p.dribbleHand = this.activeHand;

    const bounceNorm = sampleKeys(DRIBBLE_HEIGHT_NORM_KEYS, this.dribblePhase);
    const contactWeight = sampleKeys(DRIBBLE_CONTACT_KEYS, this.dribblePhase);
    const wristSnap = sampleKeys(DRIBBLE_WRIST_SNAP_KEYS, this.dribblePhase);

    // 1. IDLE_DRIBBLE: athletic ready stance, subtle weight transfer & breathing, wrist absorption
    if (this.state === 'IDLE_DRIBBLE') {
      const weightShift = Math.sin(this.stateTime * 1.65) * 0.024;
      const breath = Math.sin(this.stateTime * 2.8) * 0.010;
      const ballY = lerp(BALL_RADIUS, 0.84, bounceNorm);
      const hipDrop = (1 - bounceNorm) * 0.016;

      p.hipsPos = { x: handSign * -0.022 + weightShift, y: 0.875 - hipDrop + breath * 0.35, z: 0.02 };
      p.hipsRot = { x: 0, y: handSign * 0.16, z: weightShift * 0.35 };
      p.spineRot = { x: -0.08 - breath * 0.4, y: -weightShift * 0.25, z: 0 };
      p.chestRot = { x: -0.12 + breath * 0.6, y: handSign * -0.10, z: handSign * 0.03 };
      p.headRot = { x: 0.20, y: handSign * -0.06, z: 0 };
      p.isGroundedPose = true;

      applyGroundedLegsIK(
        p,
        { x: -0.055, z: -0.085 },
        { x: 0.055, z: 0.085 },
      );

      p.ballControl = loco.hasBall ? 'dribble' : 'free';
      p.dribbleContactWeight = loco.hasBall ? contactWeight : 0;
      p.ballLocalPos = { x: handSign * 0.28, y: ballY, z: -0.27 };

      if (loco.hasBall) {
        applyDribbleArmIK(p, handSign, p.ballLocalPos, 0.19, 0.145);
        if (this.activeHand === 'right') {
          p.rWrist = { x: wristSnap, y: 0, z: 0 };
          p.lShoulder = { x: 0.44, y: 0, z: -0.26 };
          p.lElbow = { x: 1.02, y: 0, z: 0 };
          p.lForearmY = 0.78;
        } else {
          p.lWrist = { x: wristSnap, y: 0, z: 0 };
          p.rShoulder = { x: 0.44, y: 0, z: 0.26 };
          p.rElbow = { x: 1.02, y: 0, z: 0 };
          p.rForearmY = -0.78;
        }
      }
      return p;
    }

    // 2. WALK_DRIBBLE / JOG_DRIBBLE / SPRINT_DRIBBLE / OFF_BALL_RUN
    // Locked to incremental gaitPhase with heel-strike -> flat -> toe-off roll (zero skating!)
    if (
      this.state === 'WALK_DRIBBLE' ||
      this.state === 'JOG_DRIBBLE' ||
      this.state === 'SPRINT_DRIBBLE' ||
      this.state === 'OFF_BALL_RUN'
    ) {
      const isSprint =
        this.state === 'SPRINT_DRIBBLE' ||
        (this.state === 'OFF_BALL_RUN' && loco.moveTier === 'sprint');
      const isWalk =
        this.state === 'WALK_DRIBBLE' ||
        (this.state === 'OFF_BALL_RUN' && loco.moveTier === 'walk');

      const lean = isSprint ? -0.34 : isWalk ? -0.09 : -0.20;
      const strideFwd = isSprint ? 0.82 : isWalk ? 0.36 : 0.60;
      const strideBack = isSprint ? 0.62 : isWalk ? 0.30 : 0.48;
      const swingKneePeak = isSprint ? -1.32 : isWalk ? -0.58 : -0.96;
      const stanceKnee = isSprint ? -0.30 : isWalk ? -0.14 : -0.22;

      const evalLeg = (phaseOffset: number) => {
        const theta = this.gaitPhase + phaseOffset;
        const s = Math.sin(theta); // +1 max forward, -1 max back
        const c = Math.cos(theta); // >0 swinging forward, <0 planted stance
        const swingAmt = Math.max(0, c);
        const stanceAmt = Math.max(0, -c);

        const hipX = s >= 0 ? s * strideFwd : s * strideBack;
        const kneeX =
          stanceKnee -
          swingAmt * (-swingKneePeak - Math.abs(stanceKnee)) -
          Math.max(0, s) * stanceAmt * 0.16;

        // World pitch: +0.20 heel strike at forward touch -> 0 flat midstance -> -0.45 toe-off push
        const desiredWorldFootPitch =
          c >= 0
            ? lerp(-0.18, 0.22, smoothstep01((s + 1) * 0.5))
            : s > 0.2
              ? lerp(0.0, 0.22, smoothstep01((s - 0.2) / 0.8))
              : lerp(-0.46, 0.0, smoothstep01((s + 1) / 1.2));

        const ankleX = -(hipX + kneeX) + desiredWorldFootPitch;
        const verticalReach =
          RIG_LIMB_LENGTHS.THIGH * Math.cos(hipX) +
          RIG_LIMB_LENGTHS.SHIN * Math.cos(hipX + kneeX);
        return { hipX, kneeX, ankleX, verticalReach };
      };

      const legL = evalLeg(0);
      const legR = evalLeg(Math.PI);

      // Keep lowest stance foot anchored cleanly at sole y = 0 (+ subtle sprint float)
      const doubleFloat = isSprint ? Math.pow(Math.abs(Math.cos(this.gaitPhase)), 3) * 0.028 : 0;
      const stanceHeight = Math.max(legL.verticalReach, legR.verticalReach);
      const pelvisY = stanceHeight + RIG_LIMB_LENGTHS.SOLE_OFFSET + 0.02 + doubleFloat;

      const strideSin = Math.sin(this.gaitPhase);
      p.isGroundedPose = !isSprint || doubleFloat < 0.008;
      p.hipsPos = { x: strideSin * 0.018, y: pelvisY, z: 0 };
      p.hipsRot = { x: 0, y: strideSin * (isSprint ? 0.14 : 0.08), z: 0 };
      p.spineRot = { x: lean * 0.45, y: -strideSin * 0.06, z: 0 };
      p.chestRot = { x: lean * 0.55, y: -strideSin * (isSprint ? 0.18 : 0.10), z: 0 };
      p.headRot = { x: -lean * 0.85 + 0.10, y: strideSin * 0.05, z: 0 };

      p.lHip = { x: legL.hipX, y: 0, z: -0.05 };
      p.lKnee = { x: legL.kneeX, y: 0, z: 0 };
      p.lAnkle = { x: legL.ankleX, y: 0, z: 0 };

      p.rHip = { x: legR.hipX, y: 0, z: 0.05 };
      p.rKnee = { x: legR.kneeX, y: 0, z: 0 };
      p.rAnkle = { x: legR.ankleX, y: 0, z: 0 };

      if (!loco.hasBall) {
        p.lShoulder = { x: 0.25 - strideSin * (isSprint ? 0.72 : 0.42), y: 0, z: -0.18 };
        p.lElbow = { x: isSprint ? 1.48 : 0.96, y: 0, z: 0 };
        p.rShoulder = { x: 0.25 + strideSin * (isSprint ? 0.72 : 0.42), y: 0, z: 0.18 };
        p.rElbow = { x: isSprint ? 1.48 : 0.96, y: 0, z: 0 };
        p.ballControl = 'free';
        return p;
      }

      const forwardPush = isSprint ? -0.48 : isWalk ? -0.28 : -0.38;
      const topH = isSprint ? 0.72 : 0.82;
      const ballY = lerp(BALL_RADIUS, topH, bounceNorm);
      p.ballControl = 'dribble';
      p.dribbleContactWeight = contactWeight;
      p.ballLocalPos = { x: handSign * 0.31, y: ballY, z: forwardPush };

      applyDribbleArmIK(p, handSign, p.ballLocalPos, isSprint ? 0.17 : 0.21, 0.145);
      if (this.activeHand === 'right') {
        p.rWrist = { x: wristSnap, y: 0, z: 0 };
        p.lShoulder = { x: 0.36 - strideSin * (isSprint ? 0.64 : 0.36), y: 0, z: -0.24 };
        p.lElbow = { x: isSprint ? 1.40 : 1.06, y: 0, z: 0 };
      } else {
        p.lWrist = { x: wristSnap, y: 0, z: 0 };
        p.rShoulder = { x: 0.36 + strideSin * (isSprint ? 0.64 : 0.36), y: 0, z: 0.24 };
        p.rElbow = { x: isSprint ? 1.40 : 1.06, y: 0, z: 0 };
      }
      return p;
    }

    // 3. HARD_CUT (low athletic outside-foot plant & inward torso bank)
    if (this.state === 'HARD_CUT') {
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.77, z: 0.04 };
      p.spineRot = { x: -0.18, y: 0, z: handSign * 0.15 };
      p.chestRot = { x: -0.22, y: 0, z: handSign * 0.19 };
      p.headRot = { x: 0.26, y: 0, z: -handSign * 0.12 };
      applyGroundedLegsIK(
        p,
        { x: -0.16, z: -0.18 },
        { x: 0.15, z: 0.12 },
      );
      p.rShoulder = { x: 0.72, y: 0, z: 0.34 };
      p.rElbow = { x: 1.28, y: 0, z: 0 };
      p.lShoulder = { x: 0.72, y: 0, z: -0.34 };
      p.lElbow = { x: 1.28, y: 0, z: 0 };
      p.ballControl = loco.hasBall ? 'dribble' : 'free';
      p.dribbleContactWeight = loco.hasBall ? 0.9 : 0;
      p.ballLocalPos = { x: handSign * 0.29, y: 0.62, z: -0.30 };
      if (loco.hasBall) {
        applyDribbleArmIK(p, handSign, p.ballLocalPos, 0.22, 0.14);
      }
      return p;
    }

    // 4. CROSSOVER (anticipation dip -> crisp front V-bounce -> shoulder shift)
    if (this.state === 'CROSSOVER') {
      const t = clamp01(this.stateTime / CROSSOVER_DURATION);
      const dip = sampleKeys([[0, 0], [0.22, 0.75], [0.5, 1.0], [0.8, 0.45], [1, 0]], t);
      const oldSign = (handSign === 1 ? -1 : 1) as -1 | 1;
      const transfer = sampleKeys([[0, 0], [0.18, 0.08], [0.5, 0.5], [0.82, 0.94], [1, 1]], t);

      p.isGroundedPose = true;
      p.hipsPos = { x: lerp(oldSign * 0.07, handSign * 0.06, transfer), y: 0.84 - dip * 0.10, z: 0.02 };
      p.hipsRot = { x: 0, y: handSign * 0.22 * dip, z: 0 };
      p.spineRot = { x: -0.16, y: 0, z: handSign * 0.12 * dip };
      p.chestRot = { x: -0.22, y: handSign * -0.15 * dip, z: handSign * 0.17 * dip };
      p.headRot = { x: 0.30, y: 0, z: -handSign * 0.10 * dip };
      applyGroundedLegsIK(
        p,
        { x: -0.14, z: -0.09 },
        { x: 0.14, z: 0.09 },
      );
      p.ballControl = 'dribble';
      p.dribbleHand = t < 0.5 ? (oldSign === 1 ? 'right' : 'left') : this.activeHand;
      p.dribbleContactWeight = sampleKeys([[0, 1], [0.28, 0.3], [0.5, 0], [0.72, 0.4], [1, 1]], t);
      p.ballLocalPos = {
        x: lerp(oldSign * 0.29, handSign * 0.29, transfer),
        y: Math.max(BALL_RADIUS, sampleKeys([[0, 0.80], [0.48, BALL_RADIUS], [1, 0.80]], t)),
        z: -0.37,
      };
      if (t < 0.5) {
        applyDribbleArmIK(p, oldSign, p.ballLocalPos, 0.18, 0.14);
        if (oldSign === 1) {
          p.lShoulder = { x: 0.78, y: 0, z: -0.22 };
          p.lElbow = { x: 1.02, y: 0, z: 0 };
        } else {
          p.rShoulder = { x: 0.78, y: 0, z: 0.22 };
          p.rElbow = { x: 1.02, y: 0, z: 0 };
        }
      } else {
        applyDribbleArmIK(p, handSign, p.ballLocalPos, 0.18, 0.14);
        if (handSign === 1) {
          p.lShoulder = { x: 0.78, y: 0, z: -0.24 };
          p.lElbow = { x: 1.06, y: 0, z: 0 };
        } else {
          p.rShoulder = { x: 0.78, y: 0, z: 0.24 };
          p.rElbow = { x: 1.06, y: 0, z: 0 };
        }
      }
      return p;
    }

    // 5. BETWEEN_THE_LEGS (wide split lunge -> ball passes strictly between thighs at z=0)
    if (this.state === 'BETWEEN_THE_LEGS') {
      const t = clamp01(this.stateTime / BETWEEN_LEGS_DURATION);
      const split = sampleKeys([[0, 0], [0.24, 0.88], [0.55, 1.0], [0.85, 0.35], [1, 0]], t);
      const oldSign = (handSign === 1 ? -1 : 1) as -1 | 1;
      const forwardLegSign = oldSign;

      p.isGroundedPose = true;
      p.hipsPos = { x: handSign * 0.03 * split, y: 0.82 - split * 0.11, z: 0 };
      p.hipsRot = { x: 0, y: forwardLegSign * -0.24 * split, z: 0 };
      p.spineRot = { x: -0.20 - split * 0.08, y: forwardLegSign * 0.12 * split, z: 0 };
      p.chestRot = { x: -0.22, y: forwardLegSign * 0.16 * split, z: handSign * 0.08 * split };
      p.headRot = { x: 0.32, y: 0, z: 0 };

      // Wide stance (x = +-0.14, z = +-0.32) guarantees >32cm clear diamond window under pelvis!
      const strideZ = 0.32 * split;
      applyGroundedLegsIK(
        p,
        { x: -0.14, z: forwardLegSign === -1 ? -strideZ : strideZ },
        { x: 0.14, z: forwardLegSign === 1 ? -strideZ : strideZ },
      );

      p.ballControl = 'dribble';
      p.dribbleHand = t < 0.5 ? (oldSign === 1 ? 'right' : 'left') : this.activeHand;
      p.dribbleContactWeight = sampleKeys([[0, 1], [0.26, 0.1], [0.5, 0], [0.76, 0.25], [1, 1]], t);
      p.ballLocalPos = {
        x: lerp(oldSign * 0.30, handSign * 0.30, easeInOutCubic(t)),
        y: Math.max(BALL_RADIUS, sampleKeys([[0, 0.78], [0.48, BALL_RADIUS], [1, 0.78]], t)),
        z: sampleKeys([[0, -0.26], [0.48, -0.02], [1, -0.24]], t),
      };

      if (t < 0.5) {
        applyDribbleArmIK(p, oldSign, p.ballLocalPos, 0.16, 0.14);
        if (oldSign === 1) {
          p.lShoulder = { x: 0.66, y: 0, z: -0.28 };
          p.lElbow = { x: 1.15, y: 0, z: 0 };
        } else {
          p.rShoulder = { x: 0.66, y: 0, z: 0.28 };
          p.rElbow = { x: 1.15, y: 0, z: 0 };
        }
      } else {
        applyDribbleArmIK(p, handSign, p.ballLocalPos, 0.16, 0.14);
        if (handSign === 1) {
          p.lShoulder = { x: 0.66, y: 0, z: -0.28 };
          p.lElbow = { x: 1.15, y: 0, z: 0 };
        } else {
          p.rShoulder = { x: 0.66, y: 0, z: 0.28 };
          p.rElbow = { x: 1.15, y: 0, z: 0 };
        }
      }
      return p;
    }

    // 6. BEHIND_THE_BACK (wide clearance behind glutes at z=+0.30)
    if (this.state === 'BEHIND_THE_BACK') {
      const t = clamp01(this.stateTime / BEHIND_BACK_DURATION);
      const sweep = sampleKeys([[0, 0], [0.25, 0.85], [0.52, 1.0], [0.82, 0.4], [1, 0]], t);
      const oldSign = (handSign === 1 ? -1 : 1) as -1 | 1;
      p.isGroundedPose = true;
      p.hipsPos = { x: this.behindBackSideSign * 0.08 * sweep, y: 0.82 - sweep * 0.06, z: 0 };
      p.spineRot = { x: -0.18, y: oldSign * 0.34 * sweep, z: this.behindBackSideSign * 0.14 * sweep };
      p.chestRot = { x: -0.20, y: oldSign * 0.42 * sweep, z: 0 };
      p.headRot = { x: 0.26, y: -oldSign * 0.42 * sweep, z: 0 };
      applyGroundedLegsIK(
        p,
        { x: -0.14, z: -0.06 },
        { x: 0.14, z: 0.06 },
      );
      p.rShoulder = { x: lerp(0.48, -0.58, sweep), y: 0, z: 0.22 };
      p.rElbow = { x: 1.08, y: 0, z: 0 };
      p.lShoulder = { x: lerp(0.48, -0.58, sweep), y: 0, z: -0.22 };
      p.lElbow = { x: 1.08, y: 0, z: 0 };
      p.ballControl = 'dribble';
      p.dribbleHand = t < 0.5 ? (oldSign === 1 ? 'right' : 'left') : this.activeHand;
      p.dribbleContactWeight = sampleKeys([[0, 1], [0.3, 0.2], [0.52, 0], [0.76, 0.35], [1, 1]], t);
      p.ballLocalPos = {
        x: lerp(oldSign * 0.30, handSign * 0.30, easeInOutCubic(t)),
        y: Math.max(BALL_RADIUS, sampleKeys([[0, 0.74], [0.52, BALL_RADIUS + 0.12], [1, 0.74]], t)),
        z: sampleKeys([[0, -0.22], [0.52, 0.31], [1, -0.24]], t),
      };
      return p;
    }

    // 7. STEP_BACK (explosive backward hop into wide squared shooting base)
    if (this.state === 'STEP_BACK') {
      const t = clamp01(this.stateTime / STEP_BACK_DURATION);
      const hop = sampleKeys([[0, 0], [0.28, 1.0], [0.68, 0.12], [1, 0]], t);
      const landDip = t > 0.68 ? Math.sin(((t - 0.68) / 0.32) * Math.PI) * 0.10 : 0;
      p.isGroundedPose = t > 0.68;
      p.hipsPos = { x: 0, y: 0.87 + hop * 0.19 - landDip, z: 0 };
      p.spineRot = { x: 0.08 * hop - 0.12, y: 0, z: 0 };
      p.chestRot = { x: 0.10 * hop - 0.12, y: 0, z: 0 };
      p.headRot = { x: 0.18, y: 0, z: 0 };

      if (t > 0.68) {
        applyGroundedLegsIK(p, { x: -0.09, z: -0.08 }, { x: 0.09, z: 0.08 });
      } else {
        p.lHip = { x: 0.44, y: 0.06, z: -0.14 };
        p.lKnee = { x: -0.82, y: 0, z: 0 };
        p.lAnkle = { x: -0.24 * hop, y: 0, z: 0.06 };
        p.rHip = { x: 0.38, y: -0.06, z: 0.14 };
        p.rKnee = { x: -0.74, y: 0, z: 0 };
        p.rAnkle = { x: -0.24 * hop, y: 0, z: -0.06 };
      }

      p.rShoulder = { x: 0.95, y: 0, z: -0.06 };
      p.rElbow = { x: 1.38, y: 0, z: 0 };
      p.rWrist = { x: 0.45, y: 0, z: 0 };
      p.lShoulder = { x: 0.95, y: 0, z: 0.10 };
      p.lElbow = { x: 1.38, y: 0, z: 0 };
      p.lForearmY = 0.95;
      p.ballControl = 'dribble';
      p.dribbleContactWeight = sampleKeys([[0, 1], [0.35, 0.2], [0.55, 0], [0.8, 0.6], [1, 1]], t);
      p.ballLocalPos = {
        x: handSign * 0.25,
        y: Math.max(BALL_RADIUS, sampleKeys([[0, 0.80], [0.54, BALL_RADIUS], [1, 0.82]], t)),
        z: -0.29,
      };
      return p;
    }

    // 8. SPIN_MOVE (tight tucked protect-the-ball 360)
    if (this.state === 'SPIN_MOVE') {
      const t = clamp01(this.stateTime / SPIN_MOVE_DURATION);
      const tuck = Math.sin(t * Math.PI);
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.81, z: 0 };
      p.spineRot = { x: -0.19, y: 0, z: 0 };
      p.chestRot = { x: -0.20, y: this.spinDirection * 0.24 * tuck, z: 0 };
      p.headRot = { x: 0.22, y: 0, z: 0 };
      applyGroundedLegsIK(p, { x: -0.10, z: -0.09 }, { x: 0.10, z: 0.09 });
      p.rShoulder = { x: 0.92, y: 0, z: -0.16 };
      p.rElbow = { x: 1.62, y: 0, z: 0 };
      p.rWrist = { x: 0.45, y: 0, z: 0 };
      p.lShoulder = { x: 0.92, y: 0, z: 0.18 };
      p.lElbow = { x: 1.62, y: 0, z: 0 };
      p.lForearmY = 1.05;
      p.ballControl = 'two_hands';
      return p;
    }

    // 9. PUMP_FAKE (crisp two-hand raise above brow + drop back to hip pocket)
    if (this.state === 'PUMP_FAKE') {
      const t = clamp01(this.stateTime / PUMP_FAKE_DURATION);
      const fake = sampleKeys([[0, 0], [0.22, 0.15], [0.48, 1.0], [0.76, 0.25], [1, 0]], t);
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.85 + fake * 0.045, z: 0.02 };
      p.spineRot = { x: -0.14 + fake * 0.12, y: 0, z: 0 };
      p.chestRot = { x: -0.12 + fake * 0.12, y: 0, z: 0 };
      p.headRot = { x: 0.22 - fake * 0.10, y: 0, z: 0 };
      applyGroundedLegsIK(p, { x: -0.07, z: -0.06 }, { x: 0.07, z: 0.06 });

      p.rShoulder = { x: 1.24 + fake * 0.72, y: 0, z: -0.14 };
      p.rElbow = { x: 1.48 - fake * 0.26, y: 0, z: 0 };
      p.rWrist = { x: 0.88 + fake * 0.24, y: 0, z: 0 };
      p.lShoulder = { x: 1.20 + fake * 0.68, y: 0, z: 0.20 };
      p.lElbow = { x: 1.44 - fake * 0.22, y: 0, z: 0 };
      p.lForearmY = 1.18;
      p.lWrist = { x: 0.25, y: 0, z: 0 };
      p.ballControl = 'two_hands';
      return p;
    }

    // 10. HOLD_AIM (Triple-Threat / Shot Pocket Gather with palm facing up under ball)
    if (this.state === 'HOLD_AIM') {
      const crouch = 0.04 + this.aimStrength * 0.06;
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.85 - crouch, z: 0.03 };
      p.hipsRot = { x: 0, y: 0.15, z: 0 };
      p.spineRot = { x: -0.12, y: 0, z: 0 };
      p.chestRot = { x: -0.13, y: -0.06, z: 0 };
      p.headRot = { x: 0.24, y: -0.06, z: 0 };
      applyGroundedLegsIK(p, { x: -0.07, z: -0.08 }, { x: 0.07, z: 0.07 });

      p.rShoulder = { x: 1.26 + this.aimStrength * 0.32, y: 0, z: -0.14 };
      p.rElbow = { x: 1.46, y: 0, z: 0 };
      p.rWrist = { x: 0.86, y: 0, z: 0 }; // palm faces UP under ball!
      p.lShoulder = { x: 1.22 + this.aimStrength * 0.28, y: 0, z: 0.21 };
      p.lElbow = { x: 1.42, y: 0, z: 0 };
      p.lForearmY = 1.18; // guide hand faces inward toward ball side!
      p.lWrist = { x: 0.24, y: 0, z: 0 };
      p.ballControl = 'two_hands';
      return p;
    }

    // 11. 5-PHASE NBA JUMP_SHOT / FADEAWAY (Dip -> Gather -> Set Point -> Goose-Neck -> Cushion)
    if (this.state === 'JUMP_SHOT' || this.state === 'FADEAWAY') {
      const isFade = this.state === 'FADEAWAY';
      const dur = isFade ? FADEAWAY_DURATION : JUMP_DURATION;
      const t = this.stateTime;

      let jumpY = 0;
      let fadeZ = 0;
      let legDrop = 0;

      if (t < 0.05) {
        jumpY = -0.075 * Math.sin((t / 0.05) * Math.PI);
      } else if (t < 0.49) {
        const airT = (t - 0.05) / 0.44;
        jumpY = Math.sin(airT * Math.PI) * (isFade ? 0.39 : 0.44);
        fadeZ = isFade ? Math.sin(airT * Math.PI * 0.85) * 0.28 : 0;
        legDrop = Math.sin(airT * Math.PI);
      } else {
        const landT = clamp01((t - 0.49) / (dur - 0.49));
        jumpY = -Math.sin(landT * Math.PI) * 0.12;
        fadeZ = isFade ? lerp(0.22, 0, landT) : 0;
      }

      const relTime = isFade ? RELEASE_TIME_FADEAWAY : RELEASE_TIME_JUMP;
      // Set point hits cleanly before relTime, holds follow-through goose-neck in air until 0.50s
      const gatherPhase = clamp01((t - 0.02) / (relTime - 0.06));
      const releaseSnap = clamp01((t - (relTime - 0.05)) / 0.08);
      const settleT = clamp01((t - 0.52) / 0.24);

      const torsoLean = isFade
        ? sampleKeys([[0, -0.14], [0.14, 0.10], [0.28, 0.30], [0.56, 0.20], [0.84, -0.06]], t)
        : sampleKeys([[0, -0.16], [0.14, -0.02], [0.28, 0.04], [0.52, 0.0], [0.78, -0.06]], t);

      p.isGroundedPose = t < 0.05 || t >= 0.52;
      p.hipsPos = { x: 0, y: 0.90 + jumpY, z: fadeZ };
      p.hipsRot = { x: 0, y: 0.12 * (1 - settleT * 0.5), z: 0 };
      p.spineRot = { x: torsoLean * 0.48, y: 0, z: 0 };
      p.chestRot = { x: torsoLean * 0.52, y: -0.06, z: 0 };
      p.headRot = { x: 0.20 - torsoLean * 0.65, y: -0.04, z: 0 };

      if (t >= 0.05 && t < 0.49) {
        p.lHip = { x: (isFade ? 0.38 : 0.16) * legDrop, y: 0.04, z: -0.07 };
        p.lKnee = { x: Math.min(-0.08, (isFade ? -0.34 : -0.22) * legDrop), y: 0, z: 0 };
        p.lAnkle = { x: -0.42 * legDrop, y: 0, z: 0 };
        p.rHip = { x: 0.18 * legDrop, y: -0.04, z: 0.07 };
        p.rKnee = { x: Math.min(-0.08, -0.24 * legDrop), y: 0, z: 0 };
        p.rAnkle = { x: -0.44 * legDrop, y: 0, z: 0 };
      } else {
        applyGroundedLegsIK(p, { x: -0.07, z: -0.07 }, { x: 0.07, z: 0.07 });
      }

      // Shooting arm: Set Point (elbow 90° directly under ball, wrist cocked +1.05) -> Apex Goose-Neck (-0.94)
      const setArmX = lerp(1.26, 1.88, easeOutCubic(gatherPhase));
      const releaseArmX = lerp(setArmX, isFade ? 2.60 : 2.50, easeOutBack(releaseSnap, 0.95));
      p.rShoulder = {
        x: lerp(releaseArmX, 0.68, settleT),
        y: 0,
        z: lerp(-0.14, 0.10, settleT),
      };

      const setElbowX = lerp(1.48, 1.30, gatherPhase);
      const releaseElbowX = lerp(setElbowX, 0.08, easeOutCubic(releaseSnap));
      p.rElbow = {
        x: Math.max(0.08, lerp(releaseElbowX, 0.92, settleT)),
        y: 0,
        z: 0,
      };

      // Wrist stays cocked back (+1.02) until release, snaps to goose-neck (-0.94) and holds until landing!
      p.rWrist = {
        x:
          t < relTime - 0.02
            ? lerp(0.84, 1.04, gatherPhase)
            : lerp(-0.94 * clamp01((t - (relTime - 0.02)) / 0.07), -0.10, settleT),
        y: 0,
        z: 0,
      };

      // Guide hand supports side of ball cleanly, then opens smoothly left after release
      const guideRelease = clamp01((t - (relTime - 0.01)) / 0.12);
      p.lShoulder = {
        x: lerp(lerp(1.22, 1.84, gatherPhase), 0.55, settleT),
        y: 0,
        z: lerp(0.22, -0.34, guideRelease),
      };
      p.lElbow = { x: Math.max(0.12, lerp(1.38, 0.62, guideRelease)), y: 0, z: 0 };
      p.lForearmY = lerp(1.18, 0.25, guideRelease);
      p.lWrist = { x: lerp(0.22, 0.0, guideRelease), y: 0, z: 0 };

      p.ballControl = this.hasReleasedThisShot
        ? 'free'
        : gatherPhase < 0.78
          ? 'two_hands'
          : 'right_hand';
      return p;
    }

    // 12. 2-STEP LAYUP WITH HIGH KNEE DRIVE & SOFT FINGER-ROLL
    if (this.state === 'LAYUP') {
      const t = this.stateTime;
      const airT = clamp01((t - 0.14) / 0.42);
      const jumpY = t >= 0.14 && t < 0.56 ? Math.sin(airT * Math.PI) * 0.57 : 0;
      const landDip = t >= 0.56 ? Math.sin(clamp01((t - 0.56) / 0.18) * Math.PI) * 0.12 : 0;
      const gatherT = clamp01(t / RELEASE_TIME_LAYUP);
      const postRelT = clamp01((t - RELEASE_TIME_LAYUP) / 0.18);

      p.isGroundedPose = t < 0.14 || t >= 0.56;
      p.hipsPos = { x: 0, y: 0.89 + jumpY - landDip, z: 0 };
      p.spineRot = { x: -0.14, y: 0, z: 0 };
      p.chestRot = { x: -0.10, y: -0.16 * gatherT, z: 0 };
      p.headRot = { x: 0.24, y: 0, z: 0 };

      if (t >= 0.56) {
        applyGroundedLegsIK(p, { x: -0.08, z: -0.06 }, { x: 0.08, z: 0.08 });
      } else {
        p.rHip = { x: 0.35 + Math.sin(airT * Math.PI) * 0.96, y: 0, z: 0.07 };
        p.rKnee = { x: Math.min(-0.10, -0.52 - Math.sin(airT * Math.PI) * 1.12), y: 0, z: 0 };
        p.rAnkle = { x: -0.35 * airT, y: 0, z: 0 };
        p.lHip = { x: 0.15, y: 0, z: -0.07 };
        p.lKnee = { x: -0.25, y: 0, z: 0 };
        p.lAnkle = { x: -0.45 * Math.sin(airT * Math.PI), y: 0, z: 0 };
      }

      // Soft finger-roll extension with palm facing up under ball
      p.rShoulder = { x: lerp(1.18, 2.78, easeOutCubic(gatherT)), y: 0, z: 0.05 };
      p.rElbow = { x: Math.max(0.10, lerp(1.42, 0.12, easeOutCubic(gatherT))), y: 0, z: 0 };
      p.rWrist = { x: lerp(0.82, -0.68 * postRelT, gatherT), y: 0, z: 0 };
      p.lShoulder = { x: lerp(1.16, 1.85, gatherT), y: 0, z: -0.28 * postRelT };
      p.lElbow = { x: 1.12, y: 0, z: 0 };
      p.lForearmY = lerp(1.05, 0.2, postRelT);

      p.ballControl = this.hasReleasedThisShot
        ? 'free'
        : gatherT < 0.55
          ? 'two_hands'
          : 'right_hand';
      return p;
    }

    // 13. DUNK ('tomahawk' & 'two_hand') -> RIM_HANG (hands pinned to 3.05m rim!) -> DUNK_LAND
    if (this.state === 'DUNK') {
      const t = clamp01(this.stateTime / DUNK_DURATION);
      const riseT = clamp01(this.stateTime / DUNK_SLAM_TIME);
      const flight = Math.sin(riseT * (Math.PI * 0.5));
      const cockBack = Math.sin(clamp01(riseT / 0.72) * Math.PI);
      const slamWhip = clamp01((this.stateTime - 0.30) / 0.14);

      p.isGroundedPose = false;
      // Peaks at hipsPos.y = 2.14 so extended hands slam cleanly at rim height (y = 3.05m)!
      p.hipsPos = { x: 0, y: 0.90 + flight * 1.24, z: -0.09 * riseT };
      p.spineRot = { x: lerp(-0.18, 0.12, riseT) - slamWhip * 0.24, y: 0, z: 0 };
      p.chestRot = { x: lerp(-0.16, 0.14, riseT) - slamWhip * 0.22, y: 0, z: 0 };
      p.headRot = { x: 0.24, y: 0, z: 0 };

      p.lHip = { x: 0.42 * flight, y: 0, z: -0.09 };
      p.lKnee = { x: Math.min(-0.08, -0.92 * flight), y: 0, z: 0 };
      p.lAnkle = { x: -0.38 * flight, y: 0, z: 0 };
      p.rHip = { x: 0.72 * flight, y: 0, z: 0.09 };
      p.rKnee = { x: Math.min(-0.08, -1.16 * flight), y: 0, z: 0 };
      p.rAnkle = { x: -0.42 * flight, y: 0, z: 0 };

      if (this.dunkStyle === 'two_hand') {
        p.chestRot.y = 0;
        p.rShoulder = {
          x: lerp(1.35, 3.08, riseT) - slamWhip * 0.20,
          y: 0,
          z: -0.07,
        };
        p.rElbow = { x: Math.max(0.08, lerp(1.3, 0.10, riseT) + cockBack * 0.62), y: 0, z: 0 };
        p.rWrist = { x: lerp(0.4, -0.68, slamWhip), y: 0, z: 0 };

        p.lShoulder = {
          x: lerp(1.35, 3.08, riseT) - slamWhip * 0.20,
          y: 0,
          z: 0.07,
        };
        p.lElbow = { x: Math.max(0.08, lerp(1.3, 0.10, riseT) + cockBack * 0.62), y: 0, z: 0 };
        p.lWrist = { x: lerp(0.4, -0.68, slamWhip), y: 0, z: 0 };
        p.ballControl = this.dunkSlamFired ? 'free' : 'two_hands';
      } else {
        p.chestRot.y = lerp(0, -0.24, cockBack) * (1 - slamWhip);
        p.rShoulder = {
          x: lerp(1.4, 3.16, riseT) - slamWhip * 0.24,
          y: 0,
          z: 0.06,
        };
        p.rElbow = { x: Math.max(0.08, lerp(1.25, 0.10, riseT) + cockBack * 0.70), y: 0, z: 0 };
        p.rWrist = { x: lerp(0.4, -0.74, slamWhip), y: 0, z: 0 };

        p.lShoulder = { x: lerp(1.2, 2.86, riseT) - slamWhip * 0.10, y: 0, z: -0.18 };
        p.lElbow = { x: Math.max(0.10, lerp(1.2, 0.18, riseT)), y: 0, z: 0 };
        p.ballControl = this.dunkSlamFired ? 'free' : t < 0.38 ? 'two_hands' : 'right_hand';
      }
      return p;
    }

    if (this.state === 'RIM_HANG') {
      const t = clamp01(this.stateTime / RIM_HANG_DURATION);
      const swing = Math.sin(t * Math.PI * 1.35);
      p.isGroundedPose = false;
      // Hips at 2.14 puts gripping knuckles/palms directly onto the bent orange rim (y ~ 3.01-3.05m, z ~ -5.03m)!
      p.hipsPos = { x: 0, y: 2.14 - Math.sin(t * Math.PI) * 0.025, z: -0.13 + swing * 0.06 };
      p.spineRot = { x: -0.02 + swing * 0.12, y: 0, z: 0 };
      p.chestRot = { x: -0.02 + swing * 0.10, y: 0, z: 0 };
      p.headRot = { x: 0.18, y: 0, z: 0 };

      p.rShoulder = { x: 3.02 - swing * 0.14, y: 0, z: -0.06 };
      p.rElbow = { x: 0.06, y: 0, z: 0 };
      p.rWrist = { x: -0.46, y: 0, z: 0 }; // fingers hooked down over rim!
      p.lShoulder = { x: 3.02 - swing * 0.14, y: 0, z: 0.06 };
      p.lElbow = { x: 0.06, y: 0, z: 0 };
      p.lWrist = { x: -0.46, y: 0, z: 0 };

      p.lHip = { x: 0.22 - swing * 0.36, y: 0, z: -0.07 };
      p.lKnee = { x: -0.76 - swing * 0.24, y: 0, z: 0 };
      p.rHip = { x: 0.22 - swing * 0.36, y: 0, z: 0.07 };
      p.rKnee = { x: -0.76 - swing * 0.24, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'DUNK_LAND') {
      const t = clamp01(this.stateTime / DUNK_LAND_DURATION);
      const fallT = clamp01(t / 0.44);
      const impactDip = t > 0.44 ? Math.sin(((t - 0.44) / 0.56) * Math.PI) * 0.14 : 0;
      p.hipsPos = { x: 0, y: lerp(1.94, 0.87, fallT * fallT) - impactDip, z: 0 };
      p.isGroundedPose = t >= 0.52 && this.pose.hipsPos.y <= 0.96;
      p.spineRot = { x: -0.18 * (1 - t * 0.4), y: 0, z: 0 };
      p.chestRot = { x: -0.16 * (1 - t * 0.4), y: 0, z: 0 };
      p.headRot = { x: 0.22, y: 0, z: 0 };

      if (t > 0.44) {
        applyGroundedLegsIK(p, { x: -0.08, z: -0.07 }, { x: 0.08, z: 0.07 });
      } else {
        const squat = 0.42;
        p.lHip = { x: squat, y: 0.06, z: -0.12 };
        p.lKnee = { x: -squat * 1.85, y: 0, z: 0 };
        p.lAnkle = { x: squat * 0.85, y: 0, z: 0.06 };
        p.rHip = { x: squat, y: -0.06, z: 0.12 };
        p.rKnee = { x: -squat * 1.85, y: 0, z: 0 };
        p.rAnkle = { x: squat * 0.85, y: 0, z: -0.06 };
      }

      p.rShoulder = { x: lerp(2.2, 0.55, t), y: 0, z: 0.34 };
      p.rElbow = { x: 0.85, y: 0, z: 0 };
      p.lShoulder = { x: lerp(2.2, 0.55, t), y: 0, z: -0.34 };
      p.lElbow = { x: 0.85, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    // 14. CATCH_REBOUND
    if (this.state === 'CATCH_REBOUND') {
      const t = clamp01(this.stateTime / CATCH_REBOUND_DURATION);
      const reach = Math.sin(t * Math.PI);
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.85, z: 0 };
      p.spineRot = { x: -0.14, y: 0, z: 0 };
      p.chestRot = { x: -0.16, y: 0, z: 0 };
      applyGroundedLegsIK(p, { x: -0.07, z: -0.06 }, { x: 0.07, z: 0.06 });
      p.rShoulder = { x: 1.05 + reach * 0.45, y: 0, z: -0.10 };
      p.rElbow = { x: 1.35 - reach * 0.45, y: 0, z: 0 };
      p.rWrist = { x: 0.72, y: 0, z: 0 };
      p.lShoulder = { x: 1.05 + reach * 0.45, y: 0, z: 0.12 };
      p.lElbow = { x: 1.35 - reach * 0.45, y: 0, z: 0 };
      p.lForearmY = 1.10;
      p.ballControl = 'two_hands';
      return p;
    }

    // 14b. DEFENSIVE STANCE, LATERAL SLIDE, STEAL REACH, CONTEST, BLOCK & ANKLE BROKEN
    if (this.state === 'DEF_STANCE') {
      const pulse = Math.sin(this.stateTime * 3.8) * 0.014;
      p.isGroundedPose = true;
      p.hipsPos = { x: 0, y: 0.77 + pulse, z: 0.02 };
      p.spineRot = { x: -0.14, y: 0, z: 0 };
      p.chestRot = { x: -0.16, y: 0, z: 0 };
      p.headRot = { x: 0.28, y: 0, z: 0 };
      applyGroundedLegsIK(
        p,
        { x: -0.22, z: -0.09 },
        { x: 0.22, z: 0.11 },
      );
      p.lShoulder = { x: 0.78, y: 0, z: -0.62 };
      p.lElbow = { x: 0.88, y: 0, z: 0 };
      p.lForearmY = -0.35;
      p.rShoulder = { x: 1.02, y: 0, z: 0.44 };
      p.rElbow = { x: 0.70, y: 0, z: 0 };
      p.rForearmY = 0.28;
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'DEF_SLIDE') {
      const shuf = Math.sin(this.gaitPhase);
      const lift = Math.abs(Math.cos(this.gaitPhase)) * 0.026;
      const swayX = shuf * 0.035;
      p.isGroundedPose = true;
      p.hipsPos = { x: swayX, y: 0.76 + lift, z: 0.02 };
      p.spineRot = { x: -0.15, y: 0, z: shuf * -0.06 };
      p.chestRot = { x: -0.16, y: shuf * 0.10, z: shuf * -0.07 };
      p.headRot = { x: 0.28, y: shuf * -0.06, z: 0 };

      // True lateral shuffle: left foot stays left, right foot stays right (zero crossing)
      const leftSpread = -0.25 - Math.max(0, -shuf) * 0.15 + Math.max(0, shuf) * 0.07;
      const rightSpread = 0.25 + Math.max(0, shuf) * 0.15 - Math.max(0, -shuf) * 0.07;
      applyGroundedLegsIK(
        p,
        { x: leftSpread, z: -0.07 },
        { x: rightSpread, z: 0.08 },
      );

      p.lShoulder = { x: 0.82, y: 0, z: -0.68 - Math.max(0, -shuf) * 0.15 };
      p.lElbow = { x: 0.82, y: 0, z: 0 };
      p.rShoulder = { x: 0.96, y: 0, z: 0.62 + Math.max(0, shuf) * 0.15 };
      p.rElbow = { x: 0.78, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'DEF_REACH') {
      const t = clamp01(this.stateTime / DEF_REACH_DURATION);
      const poke = Math.sin(t * Math.PI);
      p.isGroundedPose = true;
      p.hipsPos = { x: 0.04 * poke, y: 0.75 - poke * 0.04, z: -0.08 * poke };
      p.spineRot = { x: -0.18 - poke * 0.18, y: poke * 0.24, z: 0 };
      p.chestRot = { x: -0.16 - poke * 0.14, y: poke * 0.28, z: 0 };
      p.headRot = { x: 0.34, y: -poke * 0.24, z: 0 };
      applyGroundedLegsIK(
        p,
        { x: -0.16, z: 0.14 * poke },
        { x: 0.16, z: -0.24 * poke },
      );
      p.rShoulder = { x: lerp(0.95, 1.56, poke), y: 0, z: lerp(0.42, -0.14, poke) };
      p.rElbow = { x: Math.max(0.12, lerp(0.75, 0.16, poke)), y: 0, z: 0 };
      p.rWrist = { x: lerp(0.1, -0.45, poke), y: 0, z: 0 };
      p.lShoulder = { x: 0.55, y: 0, z: -0.58 };
      p.lElbow = { x: 1.08, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'DEF_CONTEST') {
      const t = clamp01(this.stateTime / DEF_CONTEST_DURATION);
      const jumpT = clamp01((this.stateTime - 0.07) / (DEF_CONTEST_DURATION - 0.18));
      const jumpY = t >= 0.10 && t <= 0.84 ? Math.sin(jumpT * Math.PI) * 0.44 : 0;
      const armReach = Math.sin(clamp01(t / 0.85) * Math.PI);
      p.isGroundedPose = jumpY < 0.02;
      p.hipsPos = { x: 0, y: 0.84 + jumpY, z: 0 };
      p.spineRot = { x: -0.06, y: 0, z: 0 };
      p.chestRot = { x: 0.06 * armReach, y: -0.12 * armReach, z: 0 };
      p.headRot = { x: 0.16, y: 0, z: 0 };

      if (p.isGroundedPose) {
        applyGroundedLegsIK(p, { x: -0.14, z: -0.05 }, { x: 0.14, z: 0.05 });
      } else {
        p.lHip = { x: 0.18, y: 0, z: -0.08 };
        p.lKnee = { x: -0.34, y: 0, z: 0 };
        p.lAnkle = { x: -0.26, y: 0, z: 0 };
        p.rHip = { x: 0.18, y: 0, z: 0.08 };
        p.rKnee = { x: -0.34, y: 0, z: 0 };
        p.rAnkle = { x: -0.26, y: 0, z: 0 };
      }

      p.rShoulder = { x: lerp(0.95, 2.94, armReach), y: 0, z: 0.08 };
      p.rElbow = { x: Math.max(0.08, lerp(0.7, 0.10, armReach)), y: 0, z: 0 };
      p.lShoulder = { x: 0.72, y: 0, z: -0.46 };
      p.lElbow = { x: 0.98, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'DEF_BLOCK') {
      const t = clamp01(this.stateTime / DEF_BLOCK_DURATION);
      const jumpT = clamp01((this.stateTime - 0.06) / (DEF_BLOCK_DURATION - 0.16));
      const jumpY = t >= 0.08 && t <= 0.86 ? Math.sin(jumpT * Math.PI) * 0.62 : 0;
      const swat = clamp01((t - 0.34) / 0.22);
      const rise = clamp01(t / 0.36);

      p.isGroundedPose = jumpY < 0.02;
      p.hipsPos = { x: 0, y: 0.85 + jumpY, z: 0 };
      p.spineRot = { x: lerp(-0.14, 0.08, rise) - swat * 0.18, y: 0, z: 0 };
      p.chestRot = { x: lerp(-0.10, 0.10, rise) - swat * 0.16, y: -0.18 * rise, z: 0 };
      p.headRot = { x: 0.20, y: 0, z: 0 };

      if (p.isGroundedPose) {
        applyGroundedLegsIK(p, { x: -0.15, z: -0.06 }, { x: 0.15, z: 0.06 });
      } else {
        const tuck = Math.sin(jumpT * Math.PI);
        p.lHip = { x: 0.24 * tuck, y: 0, z: -0.09 };
        p.lKnee = { x: Math.min(-0.08, -0.58 * tuck), y: 0, z: 0 };
        p.lAnkle = { x: -0.28 * tuck, y: 0, z: 0 };
        p.rHip = { x: 0.30 * tuck, y: 0, z: 0.09 };
        p.rKnee = { x: Math.min(-0.08, -0.68 * tuck), y: 0, z: 0 };
        p.rAnkle = { x: -0.28 * tuck, y: 0, z: 0 };
      }

      p.rShoulder = {
        x: lerp(1.0, 3.06, rise) - swat * 0.56,
        y: 0,
        z: 0.10 + swat * 0.16,
      };
      p.rElbow = { x: Math.max(0.08, lerp(0.75, 0.09, rise) + swat * 0.18), y: 0, z: 0 };
      p.rWrist = { x: -0.45 * swat, y: 0, z: 0 };
      p.lShoulder = { x: lerp(0.85, 2.55, rise) - swat * 0.32, y: 0, z: -0.22 };
      p.lElbow = { x: Math.max(0.10, lerp(0.85, 0.24, rise)), y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    if (this.state === 'ANKLE_BROKEN') {
      const t = clamp01(this.stateTime / ANKLE_BROKEN_DURATION);
      const drop = sampleKeys([[0, 0], [0.22, 0.72], [0.42, 1.0], [0.76, 0.94], [1, 0]], t);
      const flail = Math.sin(t * Math.PI * 3.0) * (1 - clamp01((t - 0.38) / 0.3));

      p.isGroundedPose = true;
      p.hipsPos = { x: 0.08 * drop, y: lerp(0.80, 0.56, drop), z: 0.04 * drop };
      p.hipsRot = { x: 0, y: -0.24 * drop, z: 0.18 * drop };
      p.spineRot = { x: -0.24 * drop, y: 0, z: 0.22 * drop };
      p.chestRot = { x: -0.20 * drop, y: 0.16 * drop, z: 0.18 * drop };
      p.headRot = { x: 0.34 * drop, y: -0.14 * drop, z: -0.16 * drop };

      applyGroundedLegsIK(
        p,
        { x: -0.24, z: -0.18 * drop },
        { x: 0.22, z: 0.28 * drop },
      );

      // Arms windmill on slip, then right hand braces down toward floor
      p.rShoulder = {
        x: lerp(0.65, 1.05, drop) + flail * 0.45,
        y: 0,
        z: lerp(0.95, 0.32, clamp01(t / 0.55)),
      };
      p.rElbow = { x: Math.max(0.16, lerp(0.45, 0.24, drop)), y: 0, z: 0 };
      p.lShoulder = {
        x: 0.65 - flail * 0.52,
        y: 0,
        z: -0.95 * drop - 0.25,
      };
      p.lElbow = { x: 0.85, y: 0, z: 0 };
      p.ballControl = 'free';
      return p;
    }

    // 15. Post-shot reactions
    const wave = Math.sin(Math.min(1, this.stateTime * 2.4) * Math.PI);
    p.isGroundedPose = true;
    p.hipsPos = { x: 0, y: 0.89, z: 0 };
    applyGroundedLegsIK(p, { x: -0.06, z: -0.05 }, { x: 0.06, z: 0.05 });

    if (this.state === 'ON_FIRE_POSE') {
      p.chestRot = { x: 0.16 * wave, y: 0, z: 0 };
      p.headRot = { x: 0.26 * wave, y: 0, z: 0 };
      p.rShoulder = { x: 1.45 * wave + 0.3, y: 0, z: 0.65 * wave + 0.2 };
      p.rElbow = { x: 1.55 * wave + 0.4, y: 0, z: 0 };
      p.lShoulder = { x: 1.45 * wave + 0.3, y: 0, z: -0.65 * wave - 0.2 };
      p.lElbow = { x: 1.55 * wave + 0.4, y: 0, z: 0 };
    } else if (this.state === 'REACT_SWISH') {
      p.chestRot = { x: -0.08, y: -0.14 * wave, z: 0 };
      p.rShoulder = { x: 0.45 + 1.35 * wave, y: 0, z: 0.18 };
      p.rElbow = { x: 0.8 + 0.8 * wave, y: 0, z: 0 };
      p.lShoulder = { x: 0.35, y: 0, z: -0.25 };
      p.lElbow = { x: 0.75, y: 0, z: 0 };
    } else if (this.state === 'REACT_MAKE') {
      p.chestRot = { x: -0.1, y: 0, z: 0 };
      p.rShoulder = { x: 0.75 + 0.55 * wave, y: 0, z: 0.12 };
      p.rElbow = { x: 1.25, y: 0, z: 0 };
      p.lShoulder = { x: 0.5, y: 0, z: -0.2 };
      p.lElbow = { x: 0.9, y: 0, z: 0 };
    } else {
      p.headRot = { x: 0.08, y: Math.sin(this.stateTime * 14) * 0.24 * wave, z: 0 };
      p.rShoulder = { x: 0.55, y: 0, z: 0.42 * wave + 0.15 };
      p.rElbow = { x: 1.1, y: 0, z: 0 };
      p.lShoulder = { x: 0.55, y: 0, z: -0.42 * wave - 0.15 };
      p.lElbow = { x: 1.1, y: 0, z: 0 };
    }

    p.ballControl = loco.hasBall ? 'dribble' : 'free';
    p.dribbleContactWeight = loco.hasBall ? 1 : 0;
    p.ballLocalPos = { x: handSign * 0.28, y: 0.78, z: -0.24 };
    if (loco.hasBall) {
      applyDribbleArmIK(p, handSign, p.ballLocalPos, 0.18, 0.145);
    }
    return p;
  }
}

const _vFootL = new THREE.Vector3();
const _vFootR = new THREE.Vector3();
const _vToeL = new THREE.Vector3();
const _vHeelL = new THREE.Vector3();
const _vToeR = new THREE.Vector3();
const _vHeelR = new THREE.Vector3();
const _vPalmR = new THREE.Vector3();
const _vPalmL = new THREE.Vector3();
const _vFloorBall = new THREE.Vector3();

function applyEuler(obj: THREE.Object3D, e: Vec3Euler): void {
  obj.rotation.set(e.x, e.y, e.z);
}

export function applyPlayerPoseToRig(
  rig: PlayerRig,
  pose: PlayerPose,
  playerPos: Vec3,
  facingYaw: number,
  outBallWorldPos: THREE.Vector3,
): void {
  rig.root.position.set(playerPos.x, 0, playerPos.z);
  rig.root.rotation.set(0, facingYaw, 0);

  rig.hips.position.set(pose.hipsPos.x, pose.hipsPos.y, pose.hipsPos.z);
  applyEuler(rig.hips, pose.hipsRot);
  applyEuler(rig.spine, pose.spineRot);
  applyEuler(rig.chest, pose.chestRot);
  applyEuler(rig.neck, pose.neckRot);
  applyEuler(rig.head, pose.headRot);

  // Secondary spring motion on headband tails & subtle shorts flare
  rig.headbandTailL.rotation.set(pose.headbandTailPitch, 0, -pose.headbandTailRoll);
  rig.headbandTailR.rotation.set(pose.headbandTailPitch * 1.08, 0, pose.headbandTailRoll * 0.85);
  rig.shortsHemL.scale.set(0.98 + pose.shortsFlutter, 1, 0.90 + pose.shortsFlutter * 0.8);
  rig.shortsHemR.scale.set(0.98 + pose.shortsFlutter, 1, 0.90 + pose.shortsFlutter * 0.8);

  applyEuler(rig.leftShoulder, pose.lShoulder);
  applyEuler(rig.leftElbow, pose.lElbow);
  rig.leftForearm.rotation.y = pose.lForearmY;
  applyEuler(rig.leftHand, pose.lWrist);

  applyEuler(rig.rightShoulder, pose.rShoulder);
  applyEuler(rig.rightElbow, pose.rElbow);
  rig.rightForearm.rotation.y = pose.rForearmY;
  applyEuler(rig.rightHand, pose.rWrist);

  applyEuler(rig.leftHip, pose.lHip);
  applyEuler(rig.leftKnee, pose.lKnee);
  applyEuler(rig.leftFoot, pose.lAnkle);

  applyEuler(rig.rightHip, pose.rHip);
  applyEuler(rig.rightKnee, pose.rKnee);
  applyEuler(rig.rightFoot, pose.rAnkle);

  rig.root.updateMatrixWorld(true);

  // Measure actual sole bottom across ankle, heel (+0.068), and toe (-0.22) on both feet
  _vToeL.set(0, -RIG_LIMB_LENGTHS.SOLE_OFFSET, -0.22).applyMatrix4(rig.leftFoot.matrixWorld);
  _vHeelL.set(0, -RIG_LIMB_LENGTHS.SOLE_OFFSET, 0.068).applyMatrix4(rig.leftFoot.matrixWorld);
  _vToeR.set(0, -RIG_LIMB_LENGTHS.SOLE_OFFSET, -0.22).applyMatrix4(rig.rightFoot.matrixWorld);
  _vHeelR.set(0, -RIG_LIMB_LENGTHS.SOLE_OFFSET, 0.068).applyMatrix4(rig.rightFoot.matrixWorld);

  const minSoleY = Math.min(_vToeL.y, _vHeelL.y, _vToeR.y, _vHeelR.y);
  // Prevent sneaker toe/heel from sinking under y=0; snap flush when grounded
  if (minSoleY < 0.0 || (pose.isGroundedPose && minSoleY > 0.002 && minSoleY < 0.08)) {
    rig.hips.position.y -= minSoleY;
    rig.root.updateMatrixWorld(true);
  }

  rig.leftFoot.getWorldPosition(_vFootL);
  rig.rightFoot.getWorldPosition(_vFootR);
  rig.root.worldToLocal(_vFootL);
  rig.root.worldToLocal(_vFootR);

  const lLift = Math.max(0, _vFootL.y - RIG_LIMB_LENGTHS.SOLE_OFFSET);
  const rLift = Math.max(0, _vFootR.y - RIG_LIMB_LENGTHS.SOLE_OFFSET);
  const lFade = Math.max(0.10, 1 - lLift * 1.15);
  const rFade = Math.max(0.10, 1 - rLift * 1.15);

  rig.leftFootShadow.position.set(_vFootL.x, 0.014, _vFootL.z - 0.06);
  rig.leftFootShadow.scale.setScalar(1 + lLift * 0.85);
  (rig.leftFootShadow.material as THREE.MeshBasicMaterial).opacity = 0.44 * lFade;

  rig.rightFootShadow.position.set(_vFootR.x, 0.014, _vFootR.z - 0.06);
  rig.rightFootShadow.scale.setScalar(1 + rLift * 0.85);
  (rig.rightFootShadow.material as THREE.MeshBasicMaterial).opacity = 0.44 * rFade;

  if (pose.ballControl === 'dribble') {
    _vFloorBall.set(pose.ballLocalPos.x, pose.ballLocalPos.y, pose.ballLocalPos.z);
    rig.root.localToWorld(_vFloorBall);

    const activePalm =
      pose.dribbleHand === 'right' ? rig.rightPalmAnchor : rig.leftPalmAnchor;
    activePalm.getWorldPosition(_vPalmR);

    outBallWorldPos.lerpVectors(_vFloorBall, _vPalmR, clamp01(pose.dribbleContactWeight));
    if (outBallWorldPos.y < BALL_RADIUS) {
      outBallWorldPos.y = BALL_RADIUS;
    }
  } else if (pose.ballControl === 'two_hands') {
    rig.rightPalmAnchor.getWorldPosition(_vPalmR);
    rig.leftPalmAnchor.getWorldPosition(_vPalmL);
    outBallWorldPos.addVectors(_vPalmR, _vPalmL).multiplyScalar(0.5);
  } else if (pose.ballControl === 'right_hand') {
    rig.rightPalmAnchor.getWorldPosition(outBallWorldPos);
  }
}
