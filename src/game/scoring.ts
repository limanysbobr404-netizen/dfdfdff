import type { GameMode, ShotResultKind } from './types';

export const BEST_SCORE_STORAGE_KEY = 'kort3d_best_scores_v1';
export const ARCADE_INITIAL_SECONDS = 60;
export const SWISH_BONUS_SECONDS = 2;
export const ON_FIRE_STREAK_THRESHOLD = 3;
export const LEGENDARY_STREAK_THRESHOLD = 6;

export interface BestRecords {
  arcadeBest: number;
  practiceBest: number;
  arcadeDefenderBest: number;
  oneVOneWins: number;
  oneVOneWinStreak: number;
  oneVOneBestStreak: number;
}

export interface ScoreEngineState {
  mode: GameMode;
  score: number;
  bestScore: number;
  isNewBest: boolean;
  streak: number;
  bestStreak: number;
  isOnFire: boolean;
  isLegendary: boolean;
  attempts: number;
  makes: number;
  swishes: number;
  banks: number;
  dunks: number;
  timeLeft: number;
}

export interface ShotScoreOutcome {
  pointsAwarded: number;
  bonusSeconds: number;
  multiplier: number;
  becameOnFire: boolean;
  becameLegendary: boolean;
  isOnFire: boolean;
  isLegendary: boolean;
  streak: number;
}

export function createScoreState(mode: GameMode, bestScore = 0): ScoreEngineState {
  return {
    mode,
    score: 0,
    bestScore: Math.max(0, Math.floor(bestScore)),
    isNewBest: false,
    streak: 0,
    bestStreak: 0,
    isOnFire: false,
    isLegendary: false,
    attempts: 0,
    makes: 0,
    swishes: 0,
    banks: 0,
    dunks: 0,
    timeLeft: mode === 'arcade' ? ARCADE_INITIAL_SECONDS : 0,
  };
}

export function applyShotResult(
  state: ScoreEngineState,
  result: ShotResultKind,
  spotBasePoints: 2 | 3,
  extraStylePoints = 0,
): ShotScoreOutcome {
  state.attempts += 1;

  if (result === 'miss') {
    state.streak = 0;
    state.isOnFire = false;
    state.isLegendary = false;
    return {
      pointsAwarded: 0,
      bonusSeconds: 0,
      multiplier: 1,
      becameOnFire: false,
      becameLegendary: false,
      isOnFire: false,
      isLegendary: false,
      streak: 0,
    };
  }

  const wasOnFire = state.isOnFire;
  const wasLegendary = state.isLegendary;
  state.makes += 1;
  state.streak += 1;
  if (state.streak > state.bestStreak) {
    state.bestStreak = state.streak;
  }

  if (result === 'swish') {
    state.swishes += 1;
  } else if (result === 'bank') {
    state.banks += 1;
  } else if (result === 'dunk') {
    state.dunks += 1;
  }

  state.isOnFire = state.streak >= ON_FIRE_STREAK_THRESHOLD;
  state.isLegendary = state.streak >= LEGENDARY_STREAK_THRESHOLD;
  const becameOnFire = !wasOnFire && state.isOnFire;
  const becameLegendary = !wasLegendary && state.isLegendary;
  const multiplier =
    state.mode === '1v1' ? 1 : state.isLegendary ? 3 : state.isOnFire ? 2 : 1;

  // In 1v1 streetball, strictly 2PT inside arc or 3PT behind arc
  const shotStyleBonus =
    state.mode === '1v1'
      ? 0
      : result === 'swish' || result === 'bank' || result === 'dunk'
        ? 1
        : 0;
  const extraBonus =
    state.mode === '1v1' ? 0 : extraStylePoints > 0 ? Math.floor(extraStylePoints) : 0;
  const pointsAwarded = (spotBasePoints + shotStyleBonus + extraBonus) * multiplier;
  state.score += pointsAwarded;

  if (state.score > state.bestScore) {
    state.bestScore = state.score;
    state.isNewBest = true;
  }

  let bonusSeconds = 0;
  if (state.mode === 'arcade' && result === 'swish') {
    bonusSeconds = SWISH_BONUS_SECONDS;
    state.timeLeft += bonusSeconds;
  }

  return {
    pointsAwarded,
    bonusSeconds,
    multiplier,
    becameOnFire,
    becameLegendary,
    isOnFire: state.isOnFire,
    isLegendary: state.isLegendary,
    streak: state.streak,
  };
}

export function getAccuracyPercent(attempts: number, makes: number): number {
  if (attempts <= 0) return 0;
  return Math.round((makes / attempts) * 100);
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function readInt(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
}

export function loadBestRecords(storage?: StorageLike | null): BestRecords {
  const fallback: BestRecords = {
    arcadeBest: 0,
    practiceBest: 0,
    arcadeDefenderBest: 0,
    oneVOneWins: 0,
    oneVOneWinStreak: 0,
    oneVOneBestStreak: 0,
  };
  const target =
    storage ??
    (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
  if (!target) return fallback;

  try {
    const raw = target.getItem(BEST_SCORE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const obj = parsed as Record<string, unknown>;
    return {
      arcadeBest: readInt(obj.arcadeBest),
      practiceBest: readInt(obj.practiceBest),
      arcadeDefenderBest: readInt(obj.arcadeDefenderBest),
      oneVOneWins: readInt(obj.oneVOneWins),
      oneVOneWinStreak: readInt(obj.oneVOneWinStreak),
      oneVOneBestStreak: readInt(obj.oneVOneBestStreak),
    };
  } catch {
    return fallback;
  }
}

export function saveBestRecords(
  records: BestRecords,
  storage?: StorageLike | null,
): BestRecords {
  const clean: BestRecords = {
    arcadeBest: readInt(records.arcadeBest),
    practiceBest: readInt(records.practiceBest),
    arcadeDefenderBest: readInt(records.arcadeDefenderBest),
    oneVOneWins: readInt(records.oneVOneWins),
    oneVOneWinStreak: readInt(records.oneVOneWinStreak),
    oneVOneBestStreak: readInt(records.oneVOneBestStreak),
  };
  const target =
    storage ??
    (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
  if (!target) return clean;

  try {
    target.setItem(BEST_SCORE_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  return clean;
}
