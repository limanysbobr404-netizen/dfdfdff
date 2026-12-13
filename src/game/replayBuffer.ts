import type { PlayerPose, Vec3Euler } from './playerAnimator';
import type { PlayerAnimState, ReplayHighlightKind, Vec3 } from './types';

export const REPLAY_CAPACITY = 180;
export const REPLAY_PLAYBACK_SPEED = 0.4;

export interface Quat4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface ReplayFrame {
  t: number;
  ballPos: Vec3;
  ballQuat: Quat4;
  ballScale: Vec3;
  ballVisible: boolean;
  rimTiltAngle: number;
  playerPos: Vec3;
  playerYaw: number;
  playerState: PlayerAnimState;
  playerPose: PlayerPose;
  opponentVisible: boolean;
  opponentPos: Vec3;
  opponentYaw: number;
  opponentState: PlayerAnimState;
  opponentPose: PlayerPose;
}

export interface ReplayRingBuffer {
  capacity: number;
  frames: ReplayFrame[];
  head: number;
  count: number;
}

export interface CapturedReplayClip {
  kind: ReplayHighlightKind;
  frames: ReplayFrame[];
  durationSec: number;
  focusPos: Vec3;
}

function createZeroVec3(): Vec3 {
  return { x: 0, y: 0, z: 0 };
}

function createZeroPose(): PlayerPose {
  return {
    hipsPos: { x: 0, y: 0.94, z: 0 },
    hipsRot: createZeroVec3(),
    spineRot: createZeroVec3(),
    chestRot: createZeroVec3(),
    neckRot: createZeroVec3(),
    headRot: createZeroVec3(),
    lShoulder: createZeroVec3(),
    lElbow: { x: 0.2, y: 0, z: 0 },
    lForearmY: 0,
    lWrist: createZeroVec3(),
    rShoulder: createZeroVec3(),
    rElbow: { x: 0.2, y: 0, z: 0 },
    rForearmY: 0,
    rWrist: createZeroVec3(),
    lHip: createZeroVec3(),
    lKnee: { x: -0.05, y: 0, z: 0 },
    lAnkle: createZeroVec3(),
    rHip: createZeroVec3(),
    rKnee: { x: -0.05, y: 0, z: 0 },
    rAnkle: createZeroVec3(),
    headbandTailPitch: 0,
    headbandTailRoll: 0,
    shortsFlutter: 0,
    isGroundedPose: true,
    ballControl: 'dribble',
    dribbleHand: 'right',
    dribbleContactWeight: 0,
    ballLocalPos: createZeroVec3(),
    ballSquash: 0,
  };
}

export function createReplayFrameSlot(): ReplayFrame {
  return {
    t: 0,
    ballPos: createZeroVec3(),
    ballQuat: { x: 0, y: 0, z: 0, w: 1 },
    ballScale: { x: 1, y: 1, z: 1 },
    ballVisible: true,
    rimTiltAngle: 0,
    playerPos: createZeroVec3(),
    playerYaw: 0,
    playerState: 'IDLE_DRIBBLE',
    playerPose: createZeroPose(),
    opponentVisible: false,
    opponentPos: createZeroVec3(),
    opponentYaw: 0,
    opponentState: 'DEF_STANCE',
    opponentPose: createZeroPose(),
  };
}

function copyVec3(dst: Vec3, src: Vec3): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
}

function copyEuler(dst: Vec3Euler, src: Vec3Euler): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
}

export function copyPoseInto(dst: PlayerPose, src: PlayerPose): void {
  copyVec3(dst.hipsPos, src.hipsPos);
  copyEuler(dst.hipsRot, src.hipsRot);
  copyEuler(dst.spineRot, src.spineRot);
  copyEuler(dst.chestRot, src.chestRot);
  copyEuler(dst.neckRot, src.neckRot);
  copyEuler(dst.headRot, src.headRot);
  copyEuler(dst.lShoulder, src.lShoulder);
  copyEuler(dst.lElbow, src.lElbow);
  dst.lForearmY = src.lForearmY;
  copyEuler(dst.lWrist, src.lWrist);
  copyEuler(dst.rShoulder, src.rShoulder);
  copyEuler(dst.rElbow, src.rElbow);
  dst.rForearmY = src.rForearmY;
  copyEuler(dst.rWrist, src.rWrist);
  copyEuler(dst.lHip, src.lHip);
  copyEuler(dst.lKnee, src.lKnee);
  copyEuler(dst.lAnkle, src.lAnkle);
  copyEuler(dst.rHip, src.rHip);
  copyEuler(dst.rKnee, src.rKnee);
  copyEuler(dst.rAnkle, src.rAnkle);
  dst.headbandTailPitch = src.headbandTailPitch;
  dst.headbandTailRoll = src.headbandTailRoll;
  dst.shortsFlutter = src.shortsFlutter;
  dst.isGroundedPose = src.isGroundedPose;
  dst.ballControl = src.ballControl;
  dst.dribbleHand = src.dribbleHand;
  dst.dribbleContactWeight = src.dribbleContactWeight;
  copyVec3(dst.ballLocalPos, src.ballLocalPos);
  dst.ballSquash = src.ballSquash;
}

function copyReplayFrameInto(dst: ReplayFrame, src: ReplayFrame): void {
  dst.t = src.t;
  copyVec3(dst.ballPos, src.ballPos);
  dst.ballQuat.x = src.ballQuat.x;
  dst.ballQuat.y = src.ballQuat.y;
  dst.ballQuat.z = src.ballQuat.z;
  dst.ballQuat.w = src.ballQuat.w;
  copyVec3(dst.ballScale, src.ballScale);
  dst.ballVisible = src.ballVisible;
  dst.rimTiltAngle = src.rimTiltAngle;
  copyVec3(dst.playerPos, src.playerPos);
  dst.playerYaw = src.playerYaw;
  dst.playerState = src.playerState;
  copyPoseInto(dst.playerPose, src.playerPose);
  dst.opponentVisible = src.opponentVisible;
  copyVec3(dst.opponentPos, src.opponentPos);
  dst.opponentYaw = src.opponentYaw;
  dst.opponentState = src.opponentState;
  copyPoseInto(dst.opponentPose, src.opponentPose);
}

export function createReplayBuffer(capacity = REPLAY_CAPACITY): ReplayRingBuffer {
  const cap = Math.max(8, Math.floor(capacity));
  return {
    capacity: cap,
    frames: Array.from({ length: cap }, () => createReplayFrameSlot()),
    head: 0,
    count: 0,
  };
}

export function clearReplayBuffer(buf: ReplayRingBuffer): void {
  buf.head = 0;
  buf.count = 0;
}

/**
 * Records a frame into the pre-allocated ring buffer with zero runtime object allocations.
 */
export function recordReplayFrame(buf: ReplayRingBuffer, src: ReplayFrame): void {
  const slot = buf.frames[buf.head];
  copyReplayFrameInto(slot, src);
  buf.head = (buf.head + 1) % buf.capacity;
  if (buf.count < buf.capacity) {
    buf.count += 1;
  }
}

export function captureHighlightClip(
  buf: ReplayRingBuffer,
  kind: ReplayHighlightKind,
  focusPos: Vec3 = { x: 0, y: 2.2, z: -4.2 },
): CapturedReplayClip | null {
  if (buf.count < 2) return null;
  const start = buf.count < buf.capacity ? 0 : buf.head;
  const ordered: ReplayFrame[] = [];
  for (let i = 0; i < buf.count; i++) {
    const idx = (start + i) % buf.capacity;
    const clone = createReplayFrameSlot();
    copyReplayFrameInto(clone, buf.frames[idx]);
    ordered.push(clone);
  }
  const t0 = ordered[0].t;
  for (let i = 0; i < ordered.length; i++) {
    ordered[i].t = Math.max(0, ordered[i].t - t0);
  }
  const durationSec = Math.max(0.1, ordered[ordered.length - 1].t);
  return {
    kind,
    frames: ordered,
    durationSec,
    focusPos: { ...focusPos },
  };
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function lerpVec3(out: Vec3, a: Vec3, b: Vec3, t: number): void {
  out.x = lerpNum(a.x, b.x, t);
  out.y = lerpNum(a.y, b.y, t);
  out.z = lerpNum(a.z, b.z, t);
}

function lerpEuler(out: Vec3Euler, a: Vec3Euler, b: Vec3Euler, t: number): void {
  out.x = lerpNum(a.x, b.x, t);
  out.y = lerpNum(a.y, b.y, t);
  out.z = lerpNum(a.z, b.z, t);
}

function lerpQuat(out: Quat4, a: Quat4, b: Quat4, t: number): void {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  out.x = lerpNum(a.x, b.x * sign, t);
  out.y = lerpNum(a.y, b.y * sign, t);
  out.z = lerpNum(a.z, b.z * sign, t);
  out.w = lerpNum(a.w, b.w * sign, t);
  const len = Math.hypot(out.x, out.y, out.z, out.w) || 1;
  out.x /= len;
  out.y /= len;
  out.z /= len;
  out.w /= len;
}

function lerpPose(out: PlayerPose, a: PlayerPose, b: PlayerPose, t: number): void {
  lerpVec3(out.hipsPos, a.hipsPos, b.hipsPos, t);
  lerpEuler(out.hipsRot, a.hipsRot, b.hipsRot, t);
  lerpEuler(out.spineRot, a.spineRot, b.spineRot, t);
  lerpEuler(out.chestRot, a.chestRot, b.chestRot, t);
  lerpEuler(out.neckRot, a.neckRot, b.neckRot, t);
  lerpEuler(out.headRot, a.headRot, b.headRot, t);
  lerpEuler(out.lShoulder, a.lShoulder, b.lShoulder, t);
  lerpEuler(out.lElbow, a.lElbow, b.lElbow, t);
  out.lForearmY = lerpNum(a.lForearmY, b.lForearmY, t);
  lerpEuler(out.lWrist, a.lWrist, b.lWrist, t);
  lerpEuler(out.rShoulder, a.rShoulder, b.rShoulder, t);
  lerpEuler(out.rElbow, a.rElbow, b.rElbow, t);
  out.rForearmY = lerpNum(a.rForearmY, b.rForearmY, t);
  lerpEuler(out.rWrist, a.rWrist, b.rWrist, t);
  lerpEuler(out.lHip, a.lHip, b.lHip, t);
  lerpEuler(out.lKnee, a.lKnee, b.lKnee, t);
  lerpEuler(out.lAnkle, a.lAnkle, b.lAnkle, t);
  lerpEuler(out.rHip, a.rHip, b.rHip, t);
  lerpEuler(out.rKnee, a.rKnee, b.rKnee, t);
  lerpEuler(out.rAnkle, a.rAnkle, b.rAnkle, t);
  out.headbandTailPitch = lerpNum(a.headbandTailPitch, b.headbandTailPitch, t);
  out.headbandTailRoll = lerpNum(a.headbandTailRoll, b.headbandTailRoll, t);
  out.shortsFlutter = lerpNum(a.shortsFlutter, b.shortsFlutter, t);
  out.isGroundedPose = t < 0.5 ? a.isGroundedPose : b.isGroundedPose;
  out.ballControl = t < 0.5 ? a.ballControl : b.ballControl;
  out.dribbleHand = t < 0.5 ? a.dribbleHand : b.dribbleHand;
  out.dribbleContactWeight = lerpNum(a.dribbleContactWeight, b.dribbleContactWeight, t);
  lerpVec3(out.ballLocalPos, a.ballLocalPos, b.ballLocalPos, t);
  out.ballSquash = lerpNum(a.ballSquash, b.ballSquash, t);
}

/**
 * Samples an interpolated frame at elapsedPlaybackSec * speedScale (0.4x slow-motion by default).
 * Returns true if clip has finished playback.
 */
export function sampleReplayClip(
  clip: CapturedReplayClip,
  elapsedPlaybackSec: number,
  outFrame: ReplayFrame,
  speedScale = REPLAY_PLAYBACK_SPEED,
): { finished: boolean; progress: number } {
  const frames = clip.frames;
  if (frames.length === 0) {
    return { finished: true, progress: 1 };
  }
  if (frames.length === 1) {
    copyReplayFrameInto(outFrame, frames[0]);
    return { finished: true, progress: 1 };
  }

  const clipTime = Math.max(0, elapsedPlaybackSec * speedScale);
  const totalDur = clip.durationSec;
  if (clipTime >= totalDur) {
    copyReplayFrameInto(outFrame, frames[frames.length - 1]);
    return { finished: true, progress: 1 };
  }

  // Find bracketing frames
  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= clipTime) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const fa = frames[lo];
  const fb = frames[Math.min(frames.length - 1, lo + 1)];
  const span = Math.max(1e-5, fb.t - fa.t);
  const alpha = Math.max(0, Math.min(1, (clipTime - fa.t) / span));

  outFrame.t = clipTime;
  lerpVec3(outFrame.ballPos, fa.ballPos, fb.ballPos, alpha);
  lerpQuat(outFrame.ballQuat, fa.ballQuat, fb.ballQuat, alpha);
  lerpVec3(outFrame.ballScale, fa.ballScale, fb.ballScale, alpha);
  outFrame.ballVisible = alpha < 0.5 ? fa.ballVisible : fb.ballVisible;
  outFrame.rimTiltAngle = lerpNum(fa.rimTiltAngle, fb.rimTiltAngle, alpha);
  lerpVec3(outFrame.playerPos, fa.playerPos, fb.playerPos, alpha);
  outFrame.playerYaw = lerpAngle(fa.playerYaw, fb.playerYaw, alpha);
  outFrame.playerState = alpha < 0.5 ? fa.playerState : fb.playerState;
  lerpPose(outFrame.playerPose, fa.playerPose, fb.playerPose, alpha);
  outFrame.opponentVisible = alpha < 0.5 ? fa.opponentVisible : fb.opponentVisible;
  lerpVec3(outFrame.opponentPos, fa.opponentPos, fb.opponentPos, alpha);
  outFrame.opponentYaw = lerpAngle(fa.opponentYaw, fb.opponentYaw, alpha);
  outFrame.opponentState = alpha < 0.5 ? fa.opponentState : fb.opponentState;
  lerpPose(outFrame.opponentPose, fa.opponentPose, fb.opponentPose, alpha);

  return {
    finished: false,
    progress: Math.max(0, Math.min(1, clipTime / totalDur)),
  };
}
