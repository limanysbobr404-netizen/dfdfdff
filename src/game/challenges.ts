import type { StorageLike } from './scoring';
import type {
  BallSkinId,
  CourtId,
  DifficultyLevel,
  GameMode,
  HairStyleId,
  JerseyKitId,
  ShotResultKind,
  SneakerStyleId,
} from './types';

export const CHALLENGES_STORAGE_KEY = 'kort3d_challenges_v1';

export type ChallengeId =
  | 'clean_hand'
  | 'ankle_breaker_shot'
  | 'above_clouds'
  | 'the_wall'
  | 'pickpocket'
  | 'sharpshooter'
  | 'street_king'
  | 'court_legend'
  | 'at_the_buzzer'
  | 'on_fire_streak';

export type ChallengeRewardType = 'court' | 'kit' | 'ball' | 'sneaker';

export interface ChallengeDef {
  id: ChallengeId;
  title: string;
  description: string;
  target: number;
  rewardType: ChallengeRewardType;
  rewardId: CourtId | JerseyKitId | BallSkinId | SneakerStyleId;
  rewardLabel: string;
  alsoUnlocksHair?: HairStyleId;
}

export const CHALLENGES: readonly ChallengeDef[] = [
  {
    id: 'clean_hand',
    title: 'Чистая рука',
    description: 'Забей 3 чистых броска (SWISH) подряд',
    target: 3,
    rewardType: 'court',
    rewardId: 'night_park',
    rewardLabel: 'Площадка «Ночной парк»',
  },
  {
    id: 'ankle_breaker_shot',
    title: 'Разбиватель лодыжек',
    description: 'Выполни ANKLE BREAKER и сразу забей',
    target: 1,
    rewardType: 'kit',
    rewardId: 'tokyo',
    rewardLabel: 'Форма «Токио #8»',
  },
  {
    id: 'above_clouds',
    title: 'Над облаками',
    description: 'Забей 2 данка в одном матче 1v1',
    target: 2,
    rewardType: 'court',
    rewardId: 'beach_court',
    rewardLabel: 'Площадка «Пляжный корт»',
  },
  {
    id: 'the_wall',
    title: 'Стена',
    description: 'Поставь 3 блокшота сопернику',
    target: 3,
    rewardType: 'ball',
    rewardId: 'black_gold',
    rewardLabel: 'Мяч «Чёрное золото»',
  },
  {
    id: 'pickpocket',
    title: 'Карманник',
    description: 'Сделай 3 перехвата мяча',
    target: 3,
    rewardType: 'sneaker',
    rewardId: 'crimson_volt',
    rewardLabel: 'Кроссовки «Кримсон» + Косы',
    alsoUnlocksHair: 'fade_braids',
  },
  {
    id: 'sharpshooter',
    title: 'Дальнобойщик',
    description: 'Забей 5 трёхочковых за один раунд Аркады',
    target: 5,
    rewardType: 'kit',
    rewardId: 'ice',
    rewardLabel: 'Форма «Айс #33»',
  },
  {
    id: 'street_king',
    title: 'Король улицы',
    description: 'Победи ИИ в 1v1 на сложности «Улица»',
    target: 1,
    rewardType: 'court',
    rewardId: 'indoor_hall',
    rewardLabel: 'Площадка «Крытый зал»',
  },
  {
    id: 'court_legend',
    title: 'Легенда двора',
    description: 'Победи ИИ в 1v1 на сложности «Профи»',
    target: 1,
    rewardType: 'ball',
    rewardId: 'volcano',
    rewardLabel: 'Мяч «Вулкан»',
  },
  {
    id: 'at_the_buzzer',
    title: 'На сирене',
    description: 'Забей решающий бросок на 00:00 или победный 1v1',
    target: 1,
    rewardType: 'ball',
    rewardId: 'ice_street',
    rewardLabel: 'Мяч «Айс-улица»',
  },
  {
    id: 'on_fire_streak',
    title: 'В огне',
    description: 'Собери серию из 5+ попаданий подряд',
    target: 5,
    rewardType: 'sneaker',
    rewardId: 'obsidian_gold',
    rewardLabel: 'Кроссовки «Обсидиан Голд»',
  },
];

export interface ChallengeRuntimeState {
  progress: Record<ChallengeId, number>;
  completed: Record<ChallengeId, boolean>;
  // Transient counters for multi-step session/streak challenges
  currentSwishStreak: number;
  matchDunks: number;
  arcadeThreeMakes: number;
}

export type ChallengeEvent =
  | { type: 'session_start'; mode: GameMode }
  | {
      type: 'shot_resolved';
      mode: GameMode;
      result: ShotResultKind;
      zonePoints: 2 | 3;
      streak: number;
      withAnkleBreakerBuff: boolean;
      isBuzzerBeater: boolean;
      isGameWinner: boolean;
    }
  | { type: 'block' }
  | { type: 'steal' }
  | { type: 'match_won'; difficulty: DifficultyLevel; withGameWinnerShot: boolean };

function createEmptyProgress(): Record<ChallengeId, number> {
  return {
    clean_hand: 0,
    ankle_breaker_shot: 0,
    above_clouds: 0,
    the_wall: 0,
    pickpocket: 0,
    sharpshooter: 0,
    street_king: 0,
    court_legend: 0,
    at_the_buzzer: 0,
    on_fire_streak: 0,
  };
}

function createEmptyCompleted(): Record<ChallengeId, boolean> {
  return {
    clean_hand: false,
    ankle_breaker_shot: false,
    above_clouds: false,
    the_wall: false,
    pickpocket: false,
    sharpshooter: false,
    street_king: false,
    court_legend: false,
    at_the_buzzer: false,
    on_fire_streak: false,
  };
}

export function createInitialChallengeState(): ChallengeRuntimeState {
  return {
    progress: createEmptyProgress(),
    completed: createEmptyCompleted(),
    currentSwishStreak: 0,
    matchDunks: 0,
    arcadeThreeMakes: 0,
  };
}

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadChallengeState(storage?: StorageLike | null): ChallengeRuntimeState {
  const base = createInitialChallengeState();
  const target = getStorage(storage);
  if (!target) return base;
  try {
    const raw = target.getItem(CHALLENGES_STORAGE_KEY);
    if (!raw) return base;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    const obj = parsed as Record<string, unknown>;
    const pRaw = (obj.progress && typeof obj.progress === 'object'
      ? obj.progress
      : {}) as Record<string, unknown>;
    const cRaw = (obj.completed && typeof obj.completed === 'object'
      ? obj.completed
      : {}) as Record<string, unknown>;

    for (const def of CHALLENGES) {
      const val = pRaw[def.id];
      const done = cRaw[def.id] === true;
      base.completed[def.id] = done;
      base.progress[def.id] =
        typeof val === 'number' && Number.isFinite(val) && val >= 0
          ? Math.min(def.target, Math.floor(val))
          : done
            ? def.target
            : 0;
      if (base.progress[def.id] >= def.target) {
        base.completed[def.id] = true;
      }
    }
    return base;
  } catch {
    return createInitialChallengeState();
  }
}

export function saveChallengeState(
  state: ChallengeRuntimeState,
  storage?: StorageLike | null,
): void {
  const target = getStorage(storage);
  if (!target) return;
  try {
    target.setItem(
      CHALLENGES_STORAGE_KEY,
      JSON.stringify({
        progress: state.progress,
        completed: state.completed,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

function tryAdvanceChallenge(
  state: ChallengeRuntimeState,
  id: ChallengeId,
  nextValue: number,
  newlyUnlocked: ChallengeDef[],
): void {
  const def = CHALLENGES.find((c) => c.id === id);
  if (!def) return;
  const clamped = Math.min(def.target, Math.max(0, Math.floor(nextValue)));
  if (clamped > state.progress[id]) {
    state.progress[id] = clamped;
  }
  if (!state.completed[id] && state.progress[id] >= def.target) {
    state.completed[id] = true;
    state.progress[id] = def.target;
    newlyUnlocked.push(def);
  }
}

/**
 * Pure challenge progression processor (prevents duplicate unlocks).
 */
export function recordChallengeEvent(
  state: ChallengeRuntimeState,
  event: ChallengeEvent,
): { newlyUnlocked: ChallengeDef[] } {
  const newlyUnlocked: ChallengeDef[] = [];

  if (event.type === 'session_start') {
    state.currentSwishStreak = 0;
    state.matchDunks = 0;
    state.arcadeThreeMakes = 0;
    return { newlyUnlocked };
  }

  if (event.type === 'block') {
    tryAdvanceChallenge(state, 'the_wall', state.progress.the_wall + 1, newlyUnlocked);
    return { newlyUnlocked };
  }

  if (event.type === 'steal') {
    tryAdvanceChallenge(state, 'pickpocket', state.progress.pickpocket + 1, newlyUnlocked);
    return { newlyUnlocked };
  }

  if (event.type === 'match_won') {
    if (event.difficulty === 'street' || event.difficulty === 'pro') {
      tryAdvanceChallenge(state, 'street_king', 1, newlyUnlocked);
    }
    if (event.difficulty === 'pro') {
      tryAdvanceChallenge(state, 'court_legend', 1, newlyUnlocked);
    }
    if (event.withGameWinnerShot) {
      tryAdvanceChallenge(state, 'at_the_buzzer', 1, newlyUnlocked);
    }
    return { newlyUnlocked };
  }

  if (event.type === 'shot_resolved') {
    if (event.result === 'miss') {
      state.currentSwishStreak = 0;
      return { newlyUnlocked };
    }

    // 1. Clean Hand (3 swishes in a row)
    if (event.result === 'swish') {
      state.currentSwishStreak += 1;
      tryAdvanceChallenge(state, 'clean_hand', state.currentSwishStreak, newlyUnlocked);
    } else {
      state.currentSwishStreak = 0;
    }

    // 2. Ankle Breaker + immediate basket
    if (event.withAnkleBreakerBuff) {
      tryAdvanceChallenge(state, 'ankle_breaker_shot', 1, newlyUnlocked);
    }

    // 3. Above Clouds (2 dunks in one 1v1 match)
    if (event.mode === '1v1' && event.result === 'dunk') {
      state.matchDunks += 1;
      tryAdvanceChallenge(state, 'above_clouds', state.matchDunks, newlyUnlocked);
    }

    // 6. Sharpshooter (5 3PT makes in one Arcade round)
    if (event.mode === 'arcade' && event.zonePoints === 3) {
      state.arcadeThreeMakes += 1;
      tryAdvanceChallenge(state, 'sharpshooter', state.arcadeThreeMakes, newlyUnlocked);
    }

    // 9. At the buzzer (00:00 buzzer-beater or 1v1 game-winner)
    if (event.isBuzzerBeater || event.isGameWinner) {
      tryAdvanceChallenge(state, 'at_the_buzzer', 1, newlyUnlocked);
    }

    // 10. On Fire Streak (5+ makes in a row)
    tryAdvanceChallenge(state, 'on_fire_streak', event.streak, newlyUnlocked);
  }

  return { newlyUnlocked };
}

export function isCourtUnlocked(state: ChallengeRuntimeState, courtId: CourtId): boolean {
  if (courtId === 'rooftop_sunset') return true;
  if (courtId === 'night_park') return state.completed.clean_hand;
  if (courtId === 'beach_court') return state.completed.above_clouds;
  if (courtId === 'indoor_hall') return state.completed.street_king;
  return false;
}

export function isKitUnlocked(state: ChallengeRuntimeState, kitId: JerseyKitId): boolean {
  if (kitId === 'sunset' || kitId === 'concrete' || kitId === 'night') return true;
  if (kitId === 'tokyo') return state.completed.ankle_breaker_shot;
  if (kitId === 'ice') return state.completed.sharpshooter;
  return false;
}

export function isBallUnlocked(state: ChallengeRuntimeState, ballId: BallSkinId): boolean {
  if (ballId === 'classic') return true;
  if (ballId === 'black_gold') return state.completed.the_wall;
  if (ballId === 'volcano') return state.completed.court_legend;
  if (ballId === 'ice_street') return state.completed.at_the_buzzer;
  return false;
}

export function isSneakerUnlocked(
  state: ChallengeRuntimeState,
  sneakerId: SneakerStyleId,
): boolean {
  if (sneakerId === 'match_kit' || sneakerId === 'triple_white') return true;
  if (sneakerId === 'crimson_volt') return state.completed.pickpocket;
  if (sneakerId === 'obsidian_gold') return state.completed.on_fire_streak;
  return false;
}

export function isHairUnlocked(state: ChallengeRuntimeState, hairId: HairStyleId): boolean {
  if (hairId === 'curls' || hairId === 'short_crop') return true;
  if (hairId === 'fade_braids') return state.completed.pickpocket;
  return false;
}

export function getUnlockHintForCourt(courtId: CourtId): string | null {
  const def = CHALLENGES.find((c) => c.rewardType === 'court' && c.rewardId === courtId);
  return def ? `${def.title}: ${def.description}` : null;
}

export function getUnlockHintForKit(kitId: JerseyKitId): string | null {
  const def = CHALLENGES.find((c) => c.rewardType === 'kit' && c.rewardId === kitId);
  return def ? `${def.title}: ${def.description}` : null;
}

export function getUnlockHintForBall(ballId: BallSkinId): string | null {
  const def = CHALLENGES.find((c) => c.rewardType === 'ball' && c.rewardId === ballId);
  return def ? `${def.title}: ${def.description}` : null;
}

export function getUnlockHintForSneaker(sneakerId: SneakerStyleId): string | null {
  const def = CHALLENGES.find((c) => c.rewardType === 'sneaker' && c.rewardId === sneakerId);
  return def ? `${def.title}: ${def.description}` : null;
}

export function getUnlockHintForHair(hairId: HairStyleId): string | null {
  const def = CHALLENGES.find((c) => c.alsoUnlocksHair === hairId);
  return def ? `${def.title}: ${def.description}` : null;
}
