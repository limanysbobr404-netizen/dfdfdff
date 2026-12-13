import type { StorageLike } from './scoring';
import { isValidCourtId } from './courts';
import type {
  BallSkinId,
  CourtId,
  HairStyleId,
  JerseyKitId,
  PlayerCustomization,
  SneakerStyleId,
} from './types';

export const CUSTOMIZATION_STORAGE_KEY = 'kort3d_customization_v1';
export const SELECTED_COURT_STORAGE_KEY = 'kort3d_selected_court_v1';

export const DEFAULT_CUSTOMIZATION: PlayerCustomization = {
  kitId: 'sunset',
  jerseyNumber: 7,
  ballSkinId: 'classic',
  hairStyle: 'curls',
  headbandEnabled: true,
  sneakerStyle: 'match_kit',
};

export const KIT_ORDER: readonly JerseyKitId[] = ['sunset', 'concrete', 'night', 'tokyo', 'ice'];
export const BALL_SKIN_ORDER: readonly BallSkinId[] = [
  'classic',
  'black_gold',
  'ice_street',
  'volcano',
];
export const HAIR_STYLE_ORDER: readonly HairStyleId[] = ['curls', 'fade_braids', 'short_crop'];
export const SNEAKER_STYLE_ORDER: readonly SneakerStyleId[] = [
  'match_kit',
  'crimson_volt',
  'triple_white',
  'obsidian_gold',
];

export const HAIR_STYLE_LABELS: Record<HairStyleId, string> = {
  curls: 'Кудри',
  fade_braids: 'Косы',
  short_crop: 'Кроп',
};

export function clampJerseyNumber(num: unknown, fallback = 7): number {
  if (typeof num !== 'number' || !Number.isFinite(num)) return fallback;
  const n = Math.floor(num);
  if (n < 0) return 0;
  if (n > 99) return 99;
  return n;
}

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function isValidKitId(v: unknown): v is JerseyKitId {
  return v === 'sunset' || v === 'concrete' || v === 'night' || v === 'tokyo' || v === 'ice';
}

export function isValidBallSkinId(v: unknown): v is BallSkinId {
  return v === 'classic' || v === 'black_gold' || v === 'ice_street' || v === 'volcano';
}

export function isValidHairStyleId(v: unknown): v is HairStyleId {
  return v === 'curls' || v === 'fade_braids' || v === 'short_crop';
}

export function isValidSneakerStyleId(v: unknown): v is SneakerStyleId {
  return (
    v === 'match_kit' ||
    v === 'crimson_volt' ||
    v === 'triple_white' ||
    v === 'obsidian_gold'
  );
}

export function loadCustomization(storage?: StorageLike | null): PlayerCustomization {
  const target = getStorage(storage);
  if (!target) return { ...DEFAULT_CUSTOMIZATION };
  try {
    const raw = target.getItem(CUSTOMIZATION_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CUSTOMIZATION };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_CUSTOMIZATION };
    const obj = parsed as Record<string, unknown>;
    return {
      kitId: isValidKitId(obj.kitId) ? obj.kitId : DEFAULT_CUSTOMIZATION.kitId,
      jerseyNumber: clampJerseyNumber(obj.jerseyNumber, DEFAULT_CUSTOMIZATION.jerseyNumber),
      ballSkinId: isValidBallSkinId(obj.ballSkinId) ? obj.ballSkinId : DEFAULT_CUSTOMIZATION.ballSkinId,
      hairStyle: isValidHairStyleId(obj.hairStyle) ? obj.hairStyle : DEFAULT_CUSTOMIZATION.hairStyle,
      headbandEnabled:
        typeof obj.headbandEnabled === 'boolean'
          ? obj.headbandEnabled
          : DEFAULT_CUSTOMIZATION.headbandEnabled,
      sneakerStyle: isValidSneakerStyleId(obj.sneakerStyle)
        ? obj.sneakerStyle
        : DEFAULT_CUSTOMIZATION.sneakerStyle,
    };
  } catch {
    return { ...DEFAULT_CUSTOMIZATION };
  }
}

export function saveCustomization(
  cust: PlayerCustomization,
  storage?: StorageLike | null,
): PlayerCustomization {
  const clean: PlayerCustomization = {
    kitId: isValidKitId(cust.kitId) ? cust.kitId : DEFAULT_CUSTOMIZATION.kitId,
    jerseyNumber: clampJerseyNumber(cust.jerseyNumber, DEFAULT_CUSTOMIZATION.jerseyNumber),
    ballSkinId: isValidBallSkinId(cust.ballSkinId)
      ? cust.ballSkinId
      : DEFAULT_CUSTOMIZATION.ballSkinId,
    hairStyle: isValidHairStyleId(cust.hairStyle) ? cust.hairStyle : DEFAULT_CUSTOMIZATION.hairStyle,
    headbandEnabled: Boolean(cust.headbandEnabled),
    sneakerStyle: isValidSneakerStyleId(cust.sneakerStyle)
      ? cust.sneakerStyle
      : DEFAULT_CUSTOMIZATION.sneakerStyle,
  };
  const target = getStorage(storage);
  if (target) {
    try {
      target.setItem(CUSTOMIZATION_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

export function loadSelectedCourt(storage?: StorageLike | null): CourtId {
  const target = getStorage(storage);
  if (!target) return 'rooftop_sunset';
  try {
    const raw = target.getItem(SELECTED_COURT_STORAGE_KEY);
    return isValidCourtId(raw) ? raw : 'rooftop_sunset';
  } catch {
    return 'rooftop_sunset';
  }
}

export function saveSelectedCourt(courtId: CourtId, storage?: StorageLike | null): CourtId {
  const clean: CourtId = isValidCourtId(courtId) ? courtId : 'rooftop_sunset';
  const target = getStorage(storage);
  if (target) {
    try {
      target.setItem(SELECTED_COURT_STORAGE_KEY, clean);
    } catch {
      // ignore
    }
  }
  return clean;
}
