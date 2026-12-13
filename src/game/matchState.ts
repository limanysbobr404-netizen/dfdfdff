import { getShotZonePoints } from './movement';
import type {
  DifficultyLevel,
  MatchTargetPoints,
  PossessionOwner,
  Vec3,
} from './types';

export const SHOT_CLOCK_SECONDS = 14;
export const CHECK_BALL_SECONDS = 1.0;

/**
 * Top of the 3-point arc (distance from rim = 5.60m > 5.15m) used for check-ball resets.
 */
export const CHECK_BALL_OFFENSE_POS: Vec3 = { x: 0, y: 0, z: 0.35 };
export const CHECK_BALL_DEFENSE_POS: Vec3 = { x: 0, y: 0, z: -1.45 };

export interface Match1v1State {
  targetPoints: MatchTargetPoints;
  difficulty: DifficultyLevel;
  playerScore: number;
  cpuScore: number;
  possession: PossessionOwner;
  needsClear: boolean;
  shotClock: number;
  checkBallTimer: number;
  winner: PossessionOwner | null;
  lastClockTickSec: number;
  lastShotIdScored: number;
}

export interface MatchClockStepEvents {
  clockTick: boolean;
  clockUrgent: boolean;
  shotClockExpired: boolean;
  checkBallEnded: boolean;
}

export interface MatchBasketOutcome {
  counted: boolean;
  violationNeedClear: boolean;
  pointsAwarded: 0 | 2 | 3;
  winner: PossessionOwner | null;
  nextPossession: PossessionOwner;
}

export function createMatch1v1State(
  targetPoints: MatchTargetPoints = 11,
  difficulty: DifficultyLevel = 'street',
): Match1v1State {
  return {
    targetPoints,
    difficulty,
    playerScore: 0,
    cpuScore: 0,
    possession: 'player',
    needsClear: false,
    shotClock: SHOT_CLOCK_SECONDS,
    checkBallTimer: 0,
    winner: null,
    lastClockTickSec: -1,
    lastShotIdScored: -1,
  };
}

/**
 * Advances the 1v1 check-ball timer or 14s shot clock.
 * Fires `clockTick` once per integer second during the final 3 seconds.
 */
export function stepMatchClock(
  state: Match1v1State,
  dt: number,
  isLivePlay: boolean,
): MatchClockStepEvents {
  const events: MatchClockStepEvents = {
    clockTick: false,
    clockUrgent: false,
    shotClockExpired: false,
    checkBallEnded: false,
  };

  if (state.winner !== null) {
    return events;
  }

  if (state.checkBallTimer > 0) {
    state.checkBallTimer = Math.max(0, state.checkBallTimer - dt);
    if (state.checkBallTimer === 0) {
      events.checkBallEnded = true;
    }
    return events;
  }

  if (!isLivePlay) {
    return events;
  }

  state.shotClock = Math.max(0, state.shotClock - dt);
  const ceilSec = Math.ceil(state.shotClock);

  if (ceilSec >= 1 && ceilSec <= 3 && ceilSec !== state.lastClockTickSec) {
    state.lastClockTickSec = ceilSec;
    events.clockTick = true;
    events.clockUrgent = ceilSec <= 1;
  }

  if (state.shotClock <= 0) {
    events.shotClockExpired = true;
    state.possession = state.possession === 'player' ? 'cpu' : 'player';
    state.needsClear = false;
    state.shotClock = SHOT_CLOCK_SECONDS;
    state.checkBallTimer = CHECK_BALL_SECONDS;
    state.lastClockTickSec = -1;
  }

  return events;
}

export function resetShotClockOnRimHit(state: Match1v1State): void {
  if (state.winner !== null) return;
  state.shotClock = SHOT_CLOCK_SECONDS;
  state.lastClockTickSec = -1;
}

/**
 * Checks if the attacker has dribbled/stepped behind the 3-point arc to satisfy CLEAR.
 */
export function updateClearStatus(state: Match1v1State, attackerPos: Vec3): boolean {
  if (!state.needsClear) return false;
  if (getShotZonePoints(attackerPos.x, attackerPos.z) === 3) {
    state.needsClear = false;
    return true;
  }
  return false;
}

/**
 * Handles turnover via steal or defensive rebound (requiring CLEAR behind 3PT arc),
 * or shot-clock violation (check ball at top of key).
 */
export function applyMatchTurnover(
  state: Match1v1State,
  newOwner: PossessionOwner,
  reason: 'steal' | 'rebound' | 'shot_clock',
): void {
  if (state.winner !== null) return;
  state.possession = newOwner;
  state.shotClock = SHOT_CLOCK_SECONDS;
  state.lastClockTickSec = -1;
  if (reason === 'shot_clock') {
    state.needsClear = false;
    state.checkBallTimer = CHECK_BALL_SECONDS;
  } else {
    state.needsClear = true;
  }
}

/**
 * Resolves a made basket in 1v1 mode with strict double-score guard, CLEAR enforcement,
 * 2PT/3PT scoring, target score check (11 or 21), and check-ball possession flip.
 */
export function recordMatchBasket(
  state: Match1v1State,
  scorer: PossessionOwner,
  zonePoints: 2 | 3,
  shotId: number,
): MatchBasketOutcome {
  if (state.winner !== null || shotId === state.lastShotIdScored) {
    return {
      counted: false,
      violationNeedClear: false,
      pointsAwarded: 0,
      winner: state.winner,
      nextPossession: state.possession,
    };
  }
  state.lastShotIdScored = shotId;

  const opponent: PossessionOwner = scorer === 'player' ? 'cpu' : 'player';

  // If attacker shot without clearing behind 3PT arc first, basket does not count
  if (state.needsClear && scorer === state.possession) {
    state.needsClear = false;
    state.possession = opponent;
    state.shotClock = SHOT_CLOCK_SECONDS;
    state.checkBallTimer = CHECK_BALL_SECONDS;
    state.lastClockTickSec = -1;
    return {
      counted: false,
      violationNeedClear: true,
      pointsAwarded: 0,
      winner: null,
      nextPossession: opponent,
    };
  }

  if (scorer === 'player') {
    state.playerScore += zonePoints;
    if (state.playerScore >= state.targetPoints) {
      state.winner = 'player';
    }
  } else {
    state.cpuScore += zonePoints;
    if (state.cpuScore >= state.targetPoints) {
      state.winner = 'cpu';
    }
  }

  if (state.winner === null) {
    state.possession = opponent;
    state.needsClear = false;
    state.shotClock = SHOT_CLOCK_SECONDS;
    state.checkBallTimer = CHECK_BALL_SECONDS;
    state.lastClockTickSec = -1;
  }

  return {
    counted: true,
    violationNeedClear: false,
    pointsAwarded: zonePoints,
    winner: state.winner,
    nextPossession: state.possession,
  };
}
