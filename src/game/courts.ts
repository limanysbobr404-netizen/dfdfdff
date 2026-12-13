import type { CourtId } from './types';

export type CourtSceneryKind = 'rooftop' | 'night_park' | 'beach' | 'indoor';

export interface CourtSkyConfig {
  zenithColor: string;
  midSkyColor: string;
  horizonColor: string;
  groundBounceColor: string;
  sunColor: string;
  sunGlowColor: string;
  sunPos: [number, number, number];
  showSun: boolean;
  showMoon: boolean;
  showStars: boolean;
  cloudColor: string;
  cloudOpacity: number;
  fogColor: number;
  fogDensity: number;
}

export interface CourtLightingConfig {
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  fillColor: number;
  fillIntensity: number;
  lampColor: number;
  lampIntensity: number;
  lampDistance: number;
  spotlightIntensity: number;
  exposure: number;
  bloomStrength: number;
  bloomThreshold: number;
}

export interface CourtSurfaceConfig {
  isWoodParquet: boolean;
  isWetAsphalt: boolean;
  apronColor: string;
  courtColor: string;
  paintColor: string;
  lineColor: string;
  threePtLineColor: string;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  clearcoat: number;
  clearcoatRoughness: number;
  curbColor: number;
  deckColor: number;
}

export interface CourtPaletteConfig {
  hoopSteelColor: number;
  padColor: number;
  padAccentColor: number;
  fenceVisible: boolean;
  treeLeafColor: number;
  treeTrunkColor: number;
  moteColor: number;
  moteOpacity: number;
}

export interface CourtConfig {
  id: CourtId;
  name: string;
  shortName: string;
  subtitle: string;
  accentHex: string;
  scenery: CourtSceneryKind;
  sky: CourtSkyConfig;
  lighting: CourtLightingConfig;
  surface: CourtSurfaceConfig;
  palette: CourtPaletteConfig;
}

export const COURT_ORDER: readonly CourtId[] = [
  'rooftop_sunset',
  'night_park',
  'beach_court',
  'indoor_hall',
];

export const COURT_CONFIGS: Record<CourtId, CourtConfig> = {
  rooftop_sunset: {
    id: 'rooftop_sunset',
    name: 'ЗАКАТ НА КРЫШЕ',
    shortName: 'Закат',
    subtitle: 'Golden Hour · Небоскрёбы',
    accentHex: '#f97316',
    scenery: 'rooftop',
    sky: {
      zenithColor: '#25396e',
      midSkyColor: '#7f4c76',
      horizonColor: '#ef8e52',
      groundBounceColor: '#3a241f',
      sunColor: '#ffe8b8',
      sunGlowColor: '#ffad5c',
      sunPos: [11.5, 16.5, -72],
      showSun: true,
      showMoon: false,
      showStars: false,
      cloudColor: '#ffbe88',
      cloudOpacity: 0.24,
      fogColor: 0xd87d56,
      fogDensity: 0.0112,
    },
    lighting: {
      hemiSky: 0x88a4e8,
      hemiGround: 0x763b29,
      hemiIntensity: 0.92,
      keyColor: 0xffb56b,
      keyIntensity: 2.55,
      keyPos: [5.5, 11.5, -17.5],
      rimColor: 0xff9b48,
      rimIntensity: 1.25,
      fillColor: 0xffe0c4,
      fillIntensity: 0.44,
      lampColor: 0xffba63,
      lampIntensity: 1.45,
      lampDistance: 15,
      spotlightIntensity: 0,
      exposure: 1.08,
      bloomStrength: 0.38,
      bloomThreshold: 0.94,
    },
    surface: {
      isWoodParquet: false,
      isWetAsphalt: false,
      apronColor: '#374151',
      courtColor: '#9c4c33',
      paintColor: '#1f293d',
      lineColor: '#f8fafc',
      threePtLineColor: '#fbbf24',
      roughness: 0.96,
      metalness: 0.04,
      envMapIntensity: 0.88,
      clearcoat: 0,
      clearcoatRoughness: 0.6,
      curbColor: 0x4b5363,
      deckColor: 0x1c2130,
    },
    palette: {
      hoopSteelColor: 0x222733,
      padColor: 0x1b1e26,
      padAccentColor: 0xeb5a28,
      fenceVisible: true,
      treeLeafColor: 0x293b2f,
      treeTrunkColor: 0x2a201c,
      moteColor: 0xffd28a,
      moteOpacity: 0.42,
    },
  },

  night_park: {
    id: 'night_park',
    name: 'НОЧНОЙ ПАРК',
    shortName: 'Ночной парк',
    subtitle: 'Прожекторы · Влажный асфальт',
    accentHex: '#38bdf8',
    scenery: 'night_park',
    sky: {
      zenithColor: '#050814',
      midSkyColor: '#0b1530',
      horizonColor: '#1b2c52',
      groundBounceColor: '#090d1a',
      sunColor: '#e2ecff',
      sunGlowColor: '#60a5fa',
      sunPos: [-15, 22, -68],
      showSun: false,
      showMoon: true,
      showStars: true,
      cloudColor: '#334d82',
      cloudOpacity: 0.14,
      fogColor: 0x0c1428,
      fogDensity: 0.0135,
    },
    lighting: {
      hemiSky: 0x4d73c9,
      hemiGround: 0x172033,
      hemiIntensity: 0.72,
      keyColor: 0xb6d6ff,
      keyIntensity: 2.05,
      keyPos: [-6.5, 13.5, -14.5],
      rimColor: 0x38bdf8,
      rimIntensity: 1.45,
      fillColor: 0x9cb8f0,
      fillIntensity: 0.36,
      lampColor: 0xffcf7a,
      lampIntensity: 3.1,
      lampDistance: 19,
      spotlightIntensity: 3.2,
      exposure: 1.12,
      bloomStrength: 0.48,
      bloomThreshold: 0.88,
    },
    surface: {
      isWoodParquet: false,
      isWetAsphalt: true,
      apronColor: '#151c2c',
      courtColor: '#1e2c45',
      paintColor: '#0f172a',
      lineColor: '#e2e8f0',
      threePtLineColor: '#38bdf8',
      roughness: 0.36,
      metalness: 0.14,
      envMapIntensity: 1.38,
      clearcoat: 0.46,
      clearcoatRoughness: 0.22,
      curbColor: 0x242c3d,
      deckColor: 0x0b101b,
    },
    palette: {
      hoopSteelColor: 0x181f2c,
      padColor: 0x0f172a,
      padAccentColor: 0x38bdf8,
      fenceVisible: true,
      treeLeafColor: 0x162b26,
      treeTrunkColor: 0x1e1817,
      moteColor: 0x93c5fd,
      moteOpacity: 0.32,
    },
  },

  beach_court: {
    id: 'beach_court',
    name: 'ПЛЯЖНЫЙ КОРТ',
    shortName: 'Пляж',
    subtitle: 'Океан · Пальмы · Солнце',
    accentHex: '#14b8a6',
    scenery: 'beach',
    sky: {
      zenithColor: '#1d7be0',
      midSkyColor: '#67c8f8',
      horizonColor: '#fde68a',
      groundBounceColor: '#d9be8b',
      sunColor: '#fffbeb',
      sunGlowColor: '#fde047',
      sunPos: [16, 25, -68],
      showSun: true,
      showMoon: false,
      showStars: false,
      cloudColor: '#ffffff',
      cloudOpacity: 0.42,
      fogColor: 0x8fd6f2,
      fogDensity: 0.0072,
    },
    lighting: {
      hemiSky: 0x9ce3ff,
      hemiGround: 0xd9b87c,
      hemiIntensity: 1.12,
      keyColor: 0xfff1c9,
      keyIntensity: 2.7,
      keyPos: [8.5, 14.5, -13.0],
      rimColor: 0x7dd3fc,
      rimIntensity: 0.95,
      fillColor: 0xfff5db,
      fillIntensity: 0.56,
      lampColor: 0xffe4a0,
      lampIntensity: 0.45,
      lampDistance: 12,
      spotlightIntensity: 0,
      exposure: 1.05,
      bloomStrength: 0.28,
      bloomThreshold: 0.96,
    },
    surface: {
      isWoodParquet: false,
      isWetAsphalt: false,
      apronColor: '#f47260',
      courtColor: '#149a96',
      paintColor: '#fb7185',
      lineColor: '#ffffff',
      threePtLineColor: '#fef08a',
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.95,
      clearcoat: 0.06,
      clearcoatRoughness: 0.5,
      curbColor: 0xe6cda0,
      deckColor: 0xe4c791,
    },
    palette: {
      hoopSteelColor: 0xf1f5f9,
      padColor: 0x0f766e,
      padAccentColor: 0xfb7185,
      fenceVisible: true,
      treeLeafColor: 0x2e9449,
      treeTrunkColor: 0x7c5c3e,
      moteColor: 0xfef3c7,
      moteOpacity: 0.28,
    },
  },

  indoor_hall: {
    id: 'indoor_hall',
    name: 'КРЫТЫЙ ЗАЛ',
    shortName: 'Крытый зал',
    subtitle: 'Паркет · Фермы · Софиты',
    accentHex: '#eab308',
    scenery: 'indoor',
    sky: {
      zenithColor: '#141219',
      midSkyColor: '#1f1b24',
      horizonColor: '#29222b',
      groundBounceColor: '#4c321e',
      sunColor: '#ffe3a3',
      sunGlowColor: '#f59e0b',
      sunPos: [0, 16, -24],
      showSun: false,
      showMoon: false,
      showStars: false,
      cloudColor: '#3a2c24',
      cloudOpacity: 0,
      fogColor: 0x1b171f,
      fogDensity: 0.0155,
    },
    lighting: {
      hemiSky: 0xffe4bd,
      hemiGround: 0x6b4728,
      hemiIntensity: 1.02,
      keyColor: 0xffe8c2,
      keyIntensity: 2.35,
      keyPos: [2.5, 11.5, -6.5],
      rimColor: 0xfbbf24,
      rimIntensity: 0.95,
      fillColor: 0xfbe5c8,
      fillIntensity: 0.62,
      lampColor: 0xffd280,
      lampIntensity: 2.5,
      lampDistance: 20,
      spotlightIntensity: 2.2,
      exposure: 1.1,
      bloomStrength: 0.34,
      bloomThreshold: 0.92,
    },
    surface: {
      isWoodParquet: true,
      isWetAsphalt: false,
      apronColor: '#242938',
      courtColor: '#c98e52',
      paintColor: '#1d3557',
      lineColor: '#f8fafc',
      threePtLineColor: '#f59e0b',
      roughness: 0.28,
      metalness: 0.04,
      envMapIntensity: 1.24,
      clearcoat: 0.72,
      clearcoatRoughness: 0.16,
      curbColor: 0x262936,
      deckColor: 0x1e2029,
    },
    palette: {
      hoopSteelColor: 0x1e2430,
      padColor: 0x1d3557,
      padAccentColor: 0xf59e0b,
      fenceVisible: false,
      treeLeafColor: 0x293b2f,
      treeTrunkColor: 0x2a201c,
      moteColor: 0xfde68a,
      moteOpacity: 0.35,
    },
  },
};

export const COURT_STORAGE_KEY = 'kort3d_unlocked_courts_v1';

export function isValidCourtId(val: unknown): val is CourtId {
  return (
    val === 'rooftop_sunset' ||
    val === 'night_park' ||
    val === 'beach_court' ||
    val === 'indoor_hall'
  );
}
