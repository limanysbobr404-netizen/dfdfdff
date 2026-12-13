import * as THREE from 'three';
import type { CourtConfig } from './courts';
import type { BallSkinId, JerseyKitId, SneakerStyleId } from './types';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PbrTextureBundle {
  courtAlbedo: THREE.Texture;
  courtNormal: THREE.Texture;
  courtRoughness: THREE.Texture;
  courtAo: THREE.Texture;

  ballAlbedo: THREE.Texture;
  ballNormal: THREE.Texture;
  ballRoughness: THREE.Texture;

  backboardAlbedo: THREE.Texture;
  backboardNormal: THREE.Texture;
  backboardRoughness: THREE.Texture;

  chainlinkAlbedo: THREE.Texture;
  chainlinkAlpha: THREE.Texture;
  chainlinkNormal: THREE.Texture;

  metalNormal: THREE.Texture;
  metalRoughness: THREE.Texture;

  woodAlbedo: THREE.Texture;
  woodNormal: THREE.Texture;
  woodRoughness: THREE.Texture;

  netAlbedo: THREE.Texture;
  netNormal: THREE.Texture;

  fabricNormal: THREE.Texture;
  fabricRoughness: THREE.Texture;

  skinNormal: THREE.Texture;
  skinRoughness: THREE.Texture;

  shoeNormal: THREE.Texture;
  shoeRoughness: THREE.Texture;

  sunsetEnv: THREE.Texture;
  softGlow: THREE.Texture;
  trailRibbon: THREE.Texture;

  dispose: () => void;
}

export function loadLocalPbrTextures(
  maxAnisotropy: number,
  onSunsetEnvReady?: (envTex: THREE.Texture) => void,
): PbrTextureBundle {
  const loader = new THREE.TextureLoader();
  const all: THREE.Texture[] = [];

  const loadTex = (
    url: string,
    opts: {
      srgb?: boolean;
      repeatX?: number;
      repeatY?: number;
      wrapS?: THREE.Wrapping;
      wrapT?: THREE.Wrapping;
      anisotropy?: number;
      onLoad?: (t: THREE.Texture) => void;
    } = {},
  ): THREE.Texture => {
    const tex = loader.load(url, (loaded) => {
      loaded.needsUpdate = true;
      opts.onLoad?.(loaded);
    });
    tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = opts.wrapS ?? THREE.ClampToEdgeWrapping;
    tex.wrapT = opts.wrapT ?? THREE.ClampToEdgeWrapping;
    if (opts.repeatX !== undefined || opts.repeatY !== undefined) {
      tex.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
    }
    tex.anisotropy = opts.anisotropy ?? maxAnisotropy;
    all.push(tex);
    return tex;
  };

  const courtAlbedo = loadTex('/textures/court_albedo.png', { srgb: true });
  const courtNormal = loadTex('/textures/court_normal.png');
  const courtRoughness = loadTex('/textures/court_roughness.png');
  const courtAo = loadTex('/textures/court_ao.png');

  const ballAlbedo = loadTex('/textures/ball_albedo.png', {
    srgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  const ballNormal = loadTex('/textures/ball_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  const ballRoughness = loadTex('/textures/ball_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });

  const backboardAlbedo = loadTex('/textures/backboard_albedo.png', { srgb: true });
  const backboardNormal = loadTex('/textures/backboard_normal.png');
  const backboardRoughness = loadTex('/textures/backboard_roughness.png');

  const chainlinkAlbedo = loadTex('/textures/chainlink_albedo.png', {
    srgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 18,
    repeatY: 3,
  });
  const chainlinkAlpha = loadTex('/textures/chainlink_alpha.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 18,
    repeatY: 3,
  });
  const chainlinkNormal = loadTex('/textures/chainlink_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 18,
    repeatY: 3,
  });

  const metalNormal = loadTex('/textures/metal_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });
  const metalRoughness = loadTex('/textures/metal_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });

  const woodAlbedo = loadTex('/textures/wood_albedo.png', {
    srgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 1,
  });
  const woodNormal = loadTex('/textures/wood_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 1,
  });
  const woodRoughness = loadTex('/textures/wood_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 1,
  });

  const netAlbedo = loadTex('/textures/net_albedo.png', {
    srgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  const netNormal = loadTex('/textures/net_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });

  const fabricNormal = loadTex('/textures/fabric_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });
  const fabricRoughness = loadTex('/textures/fabric_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });

  const skinNormal = loadTex('/textures/skin_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });
  const skinRoughness = loadTex('/textures/skin_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    repeatX: 2,
    repeatY: 2,
  });

  const shoeNormal = loadTex('/textures/shoe_normal.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  const shoeRoughness = loadTex('/textures/shoe_roughness.png', {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });

  const sunsetEnv = loadTex('/textures/sunset_env.png', {
    srgb: true,
    anisotropy: 1,
    onLoad: (loaded) => {
      loaded.mapping = THREE.EquirectangularReflectionMapping;
      onSunsetEnvReady?.(loaded);
    },
  });
  sunsetEnv.mapping = THREE.EquirectangularReflectionMapping;

  const softGlow = loadTex('/textures/soft_glow.png', { srgb: true, anisotropy: 1 });
  const trailRibbon = loadTex('/textures/trail_ribbon.png', {
    srgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });

  return {
    courtAlbedo,
    courtNormal,
    courtRoughness,
    courtAo,
    ballAlbedo,
    ballNormal,
    ballRoughness,
    backboardAlbedo,
    backboardNormal,
    backboardRoughness,
    chainlinkAlbedo,
    chainlinkAlpha,
    chainlinkNormal,
    metalNormal,
    metalRoughness,
    woodAlbedo,
    woodNormal,
    woodRoughness,
    netAlbedo,
    netNormal,
    fabricNormal,
    fabricRoughness,
    skinNormal,
    skinRoughness,
    shoeNormal,
    shoeRoughness,
    sunsetEnv,
    softGlow,
    trailRibbon,
    dispose: () => {
      for (const tex of all) {
        tex.dispose();
      }
    },
  };
}

export function createCityWindowsTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const [canvas, ctx] = createCanvas(w, h);
  const rand = mulberry32(5519);

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  const cols = 8;
  const rows = 20;
  const cellW = w / cols;
  const cellH = h / rows;

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (rand() < 0.42) {
        const warm = rand() > 0.24;
        ctx.fillStyle = warm
          ? `rgba(255, ${Math.floor(195 + rand() * 50)}, ${Math.floor(105 + rand() * 65)}, ${0.65 + rand() * 0.35})`
          : `rgba(175, 215, 255, ${0.42 + rand() * 0.35})`;
        ctx.fillRect(c * cellW + 5, r * cellH + 5, cellW - 10, cellH - 11);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface JerseyKitConfig {
  id: JerseyKitId | 'rival';
  label: string;
  defaultNumber: number;
  numberText: string;
  wordmark?: string;
  jerseyBg: string;
  jerseyBgShade: string;
  trimPrimary: string;
  trimSecondary: string;
  numberFill: string;
  numberStroke: string;
  shortsBg: string;
  shoeUpper: string;
  shoeAccent: string;
  headband: string;
}

export const JERSEY_KITS: Record<JerseyKitId, JerseyKitConfig> = {
  sunset: {
    id: 'sunset',
    label: 'Закат #7',
    defaultNumber: 7,
    numberText: '7',
    wordmark: 'STREET',
    jerseyBg: '#1b1f2d',
    jerseyBgShade: '#111420',
    trimPrimary: '#f97316',
    trimSecondary: '#fbbf24',
    numberFill: '#fff7ed',
    numberStroke: '#ea580c',
    shortsBg: '#171b27',
    shoeUpper: '#1c202c',
    shoeAccent: '#f97316',
    headband: '#f97316',
  },
  concrete: {
    id: 'concrete',
    label: 'Бетон #23',
    defaultNumber: 23,
    numberText: '23',
    wordmark: 'STREET',
    jerseyBg: '#edeef2',
    jerseyBgShade: '#cfd4df',
    trimPrimary: '#dc2626',
    trimSecondary: '#1e293b',
    numberFill: '#dc2626',
    numberStroke: '#0f172a',
    shortsBg: '#e2e5ed',
    shoeUpper: '#f8fafc',
    shoeAccent: '#dc2626',
    headband: '#dc2626',
  },
  night: {
    id: 'night',
    label: 'Ночь #11',
    defaultNumber: 11,
    numberText: '11',
    wordmark: 'STREET',
    jerseyBg: '#16284f',
    jerseyBgShade: '#0d1a38',
    trimPrimary: '#fbbf24',
    trimSecondary: '#f8fafc',
    numberFill: '#fbbf24',
    numberStroke: '#0f172a',
    shortsBg: '#122142',
    shoeUpper: '#162447',
    shoeAccent: '#fbbf24',
    headband: '#fbbf24',
  },
  tokyo: {
    id: 'tokyo',
    label: 'Токио #8',
    defaultNumber: 8,
    numberText: '8',
    wordmark: 'TOKYO',
    jerseyBg: '#141522',
    jerseyBgShade: '#0b0c16',
    trimPrimary: '#ec4899',
    trimSecondary: '#22d3ee',
    numberFill: '#fdf2f8',
    numberStroke: '#db2777',
    shortsBg: '#121320',
    shoeUpper: '#181928',
    shoeAccent: '#ec4899',
    headband: '#ec4899',
  },
  ice: {
    id: 'ice',
    label: 'Айс #33',
    defaultNumber: 33,
    numberText: '33',
    wordmark: 'ICE',
    jerseyBg: '#e0f2fe',
    jerseyBgShade: '#bae6fd',
    trimPrimary: '#0284c7',
    trimSecondary: '#0f172a',
    numberFill: '#0c4a6e',
    numberStroke: '#f8fafc',
    shortsBg: '#cfe9fb',
    shoeUpper: '#f0f9ff',
    shoeAccent: '#0284c7',
    headband: '#0284c7',
  },
};

export const RIVAL_KIT_CONFIG: JerseyKitConfig = {
  id: 'rival',
  label: 'Соперник #15',
  defaultNumber: 15,
  numberText: '15',
  wordmark: 'RIVAL',
  jerseyBg: '#6d132b',
  jerseyBgShade: '#430919',
  trimPrimary: '#38bdf8',
  trimSecondary: '#fde047',
  numberFill: '#f8fafc',
  numberStroke: '#1e1b4b',
  shortsBg: '#520d20',
  shoeUpper: '#f1f5f9',
  shoeAccent: '#38bdf8',
  headband: '#38bdf8',
};

export interface SneakerPalette {
  id: SneakerStyleId;
  label: string;
  upper: string;
  accent: string;
  midsole: string;
}

export const SNEAKER_STYLES: Record<SneakerStyleId, SneakerPalette> = {
  match_kit: {
    id: 'match_kit',
    label: 'В цвет формы',
    upper: '#1c202c',
    accent: '#f97316',
    midsole: '#f8fafc',
  },
  crimson_volt: {
    id: 'crimson_volt',
    label: 'Кримсон-вольт',
    upper: '#191822',
    accent: '#fb7185',
    midsole: '#f8fafc',
  },
  triple_white: {
    id: 'triple_white',
    label: 'Белоснежные',
    upper: '#f8fafc',
    accent: '#cbd5e1',
    midsole: '#ffffff',
  },
  obsidian_gold: {
    id: 'obsidian_gold',
    label: 'Обсидиан Голд',
    upper: '#11131a',
    accent: '#fbbf24',
    midsole: '#f1f5f9',
  },
};

export interface BallSkinMeta {
  id: BallSkinId;
  label: string;
  baseRgb: [number, number, number];
  highlightRgb: [number, number, number];
  seamRgb: [number, number, number];
  seamBevelRgb: [number, number, number];
  metalness: number;
  roughness: number;
  envMapIntensity: number;
  swatchColor: string;
  swatchAccent: string;
}

export const BALL_SKINS: Record<BallSkinId, BallSkinMeta> = {
  classic: {
    id: 'classic',
    label: 'Классика',
    baseRgb: [216, 91, 31],
    highlightRgb: [238, 120, 48],
    seamRgb: [22, 22, 26],
    seamBevelRgb: [240, 125, 52],
    metalness: 0.04,
    roughness: 1.0,
    envMapIntensity: 0.92,
    swatchColor: '#d85b1f',
    swatchAccent: '#18181b',
  },
  black_gold: {
    id: 'black_gold',
    label: 'Чёрное золото',
    baseRgb: [32, 34, 42],
    highlightRgb: [56, 58, 70],
    seamRgb: [228, 176, 52],
    seamBevelRgb: [248, 202, 86],
    metalness: 0.24,
    roughness: 0.86,
    envMapIntensity: 1.15,
    swatchColor: '#20222a',
    swatchAccent: '#eab308',
  },
  ice_street: {
    id: 'ice_street',
    label: 'Айс-улица',
    baseRgb: [204, 228, 245],
    highlightRgb: [232, 246, 255],
    seamRgb: [22, 86, 146],
    seamBevelRgb: [56, 162, 228],
    metalness: 0.08,
    roughness: 0.92,
    envMapIntensity: 1.05,
    swatchColor: '#cbe4f5',
    swatchAccent: '#0284c7',
  },
  volcano: {
    id: 'volcano',
    label: 'Вулкан',
    baseRgb: [46, 20, 24],
    highlightRgb: [148, 38, 28],
    seamRgb: [255, 118, 28],
    seamBevelRgb: [255, 178, 56],
    metalness: 0.12,
    roughness: 0.92,
    envMapIntensity: 1.02,
    swatchColor: '#3a1418',
    swatchAccent: '#f97316',
  },
};

export interface PlayerKitTextures {
  jersey: THREE.CanvasTexture;
  shorts: THREE.CanvasTexture;
  shoe: THREE.CanvasTexture;
}

export function createPlayerKitTextures(
  kit: JerseyKitConfig,
  maxAnisotropy: number,
  overrides?: {
    numberText?: string;
    sneakerStyle?: SneakerStyleId;
  },
): PlayerKitTextures {
  const displayNumber = overrides?.numberText ?? kit.numberText;
  const sneakerStyle = overrides?.sneakerStyle ?? 'match_kit';
  const sneakerPalette = SNEAKER_STYLES[sneakerStyle];
  const shoeUpperColor = sneakerStyle === 'match_kit' ? kit.shoeUpper : sneakerPalette.upper;
  const shoeAccentColor = sneakerStyle === 'match_kit' ? kit.shoeAccent : sneakerPalette.accent;
  const midsoleColor = sneakerStyle === 'match_kit' ? '#f8fafc' : sneakerPalette.midsole;

  // 1. Jersey Texture (u = 0.5 is BACK facing camera when cylinder rotated PI)
  const jW = 512;
  const jH = 512;
  const [jCanvas, jCtx] = createCanvas(jW, jH);
  const rand = mulberry32(31415);

  const grad = jCtx.createLinearGradient(0, 0, 0, jH);
  grad.addColorStop(0, kit.jerseyBg);
  grad.addColorStop(0.68, kit.jerseyBg);
  grad.addColorStop(1, kit.jerseyBgShade);
  jCtx.fillStyle = grad;
  jCtx.fillRect(0, 0, jW, jH);

  // Breathable mesh perforations & athletic weave contrast
  for (let y = 0; y < jH; y += 5) {
    for (let x = 0; x < jW; x += 5) {
      jCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.085)';
      jCtx.fillRect(x, y, 2.2, 2.2);
    }
  }

  // Soft cloth fold creases on lower back
  for (const fx of [jW * 0.4, jW * 0.5, jW * 0.6]) {
    const fg = jCtx.createLinearGradient(fx - 20, jH * 0.52, fx + 20, jH * 0.52);
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(0.5, 'rgba(0,0,0,0.16)');
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    jCtx.fillStyle = fg;
    jCtx.fillRect(fx - 20, jH * 0.52, 40, jH * 0.48);
  }

  // Side vertical racing stripes + stitched seam border
  for (const sx of [jW * 0.25, jW * 0.75]) {
    jCtx.fillStyle = kit.trimPrimary;
    jCtx.fillRect(sx - 13, 0, 26, jH);
    jCtx.fillStyle = kit.trimSecondary;
    jCtx.fillRect(sx - 4, 0, 8, jH);
    jCtx.strokeStyle = 'rgba(255,255,255,0.22)';
    jCtx.lineWidth = 1.5;
    jCtx.setLineDash([4, 3]);
    jCtx.strokeRect(sx - 13, 0, 26, jH);
    jCtx.setLineDash([]);
  }

  // Top collar trim & bottom hem trim
  jCtx.fillStyle = kit.trimPrimary;
  jCtx.fillRect(0, 0, jW, 20);
  jCtx.fillStyle = kit.trimSecondary;
  jCtx.fillRect(0, 20, jW, 6);
  jCtx.fillStyle = kit.trimPrimary;
  jCtx.fillRect(0, jH - 18, jW, 12);

  // Bold stitched athletic number on BACK
  jCtx.textAlign = 'center';
  jCtx.textBaseline = 'middle';
  const numFontSize = displayNumber.length >= 2 ? 166 : 180;
  jCtx.font = `italic 800 ${numFontSize}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  jCtx.lineJoin = 'round';
  jCtx.lineWidth = 14;
  jCtx.strokeStyle = kit.numberStroke;
  jCtx.strokeText(displayNumber, jW * 0.5, jH * 0.52);
  jCtx.fillStyle = kit.numberFill;
  jCtx.fillText(displayNumber, jW * 0.5, jH * 0.52);

  // Small crisp wordmark above back number
  jCtx.font = '700 28px "Barlow Condensed", sans-serif';
  jCtx.fillStyle = kit.trimSecondary;
  jCtx.fillText(kit.wordmark ?? 'STREET', jW * 0.5, jH * 0.24);

  // Front mini-number at edges (u = 0 / 1)
  jCtx.font = 'italic 800 84px "Barlow Condensed", sans-serif';
  jCtx.lineWidth = 7;
  jCtx.strokeText(displayNumber, 0, jH * 0.46);
  jCtx.fillText(displayNumber, 0, jH * 0.46);
  jCtx.strokeText(displayNumber, jW, jH * 0.46);
  jCtx.fillText(displayNumber, jW, jH * 0.46);

  const jersey = new THREE.CanvasTexture(jCanvas);
  jersey.colorSpace = THREE.SRGBColorSpace;
  jersey.wrapS = THREE.RepeatWrapping;
  jersey.anisotropy = maxAnisotropy;
  jersey.needsUpdate = true;

  // 2. Shorts Texture
  const sSize = 256;
  const [sCanvas, sCtx] = createCanvas(sSize, sSize);
  sCtx.fillStyle = kit.shortsBg;
  sCtx.fillRect(0, 0, sSize, sSize);
  for (let y = 0; y < sSize; y += 5) {
    for (let x = 0; x < sSize; x += 5) {
      sCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.075)';
      sCtx.fillRect(x, y, 2, 2);
    }
  }
  sCtx.fillStyle = kit.trimSecondary;
  sCtx.fillRect(0, sSize - 14, sSize, 9);
  for (const sx of [sSize * 0.25, sSize * 0.75]) {
    sCtx.fillStyle = kit.trimPrimary;
    sCtx.fillRect(sx - 9, 0, 18, sSize - 14);
  }

  const shorts = new THREE.CanvasTexture(sCanvas);
  shorts.colorSpace = THREE.SRGBColorSpace;
  shorts.wrapS = THREE.RepeatWrapping;
  shorts.anisotropy = maxAnisotropy;
  shorts.needsUpdate = true;

  // 3. Sneaker Upper Texture with panel stitching & side accent
  const shSize = 256;
  const [shCanvas, shCtx] = createCanvas(shSize, shSize);
  shCtx.fillStyle = shoeUpperColor;
  shCtx.fillRect(0, 0, shSize, shSize);
  shCtx.fillStyle = shoeAccentColor;
  shCtx.beginPath();
  shCtx.moveTo(0, shSize * 0.5);
  shCtx.lineTo(shSize, shSize * 0.22);
  shCtx.lineTo(shSize, shSize * 0.44);
  shCtx.lineTo(0, shSize * 0.68);
  shCtx.closePath();
  shCtx.fill();

  // Suede overlay stitching
  shCtx.strokeStyle = 'rgba(255,255,255,0.22)';
  shCtx.lineWidth = 2;
  shCtx.setLineDash([5, 4]);
  shCtx.beginPath();
  shCtx.moveTo(8, shSize * 0.46);
  shCtx.lineTo(shSize - 8, shSize * 0.2);
  shCtx.stroke();
  shCtx.setLineDash([]);

  // Crisp midsole bottom edge
  shCtx.fillStyle = midsoleColor;
  shCtx.fillRect(0, shSize * 0.76, shSize, shSize * 0.24);
  shCtx.fillStyle = '#cbd5e1';
  shCtx.fillRect(0, shSize * 0.76, shSize, 4);

  const shoe = new THREE.CanvasTexture(shCanvas);
  shoe.colorSpace = THREE.SRGBColorSpace;
  shoe.anisotropy = maxAnisotropy;
  shoe.needsUpdate = true;

  return { jersey, shorts, shoe };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a realistic pebbled basketball leather albedo CanvasTexture matching ball_normal/roughness UV seams.
 */
export function createBallSkinTexture(
  skinId: BallSkinId,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const meta = BALL_SKINS[skinId];
  const W = 512;
  const H = 256;
  const [canvas, ctx] = createCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const data = img.data;
  const rand = mulberry32(skinId === 'volcano' ? 8841 : skinId === 'ice_street' ? 3319 : 7127);

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const theta = u * Math.PI * 2;

      const dEq = Math.abs(v - 0.5) * H;
      const dM1 = Math.min(Math.abs(u - 0.25), 1 - Math.abs(u - 0.25)) * W;
      const dM2 = Math.min(Math.abs(u - 0.75), 1 - Math.abs(u - 0.75)) * W;
      const ribA = Math.abs(v - (0.5 + 0.34 * Math.sin(theta * 2))) * H;
      const ribB = Math.abs(v - (0.5 + 0.34 * Math.sin(theta * 2 + Math.PI))) * H;

      const slopeA = Math.hypot(1, ((0.34 * 2 * Math.PI * H) / W) * Math.cos(theta * 2));
      const slopeB = Math.hypot(1, ((0.34 * 2 * Math.PI * H) / W) * Math.cos(theta * 2 + Math.PI));

      const seamDist = Math.min(dEq, dM1, dM2, ribA / slopeA, ribB / slopeB);
      const seamMask = smoothstep(3.0, 1.5, seamDist);
      const bevelMask = smoothstep(4.6, 2.8, seamDist) * (1 - seamMask);

      const grain = (rand() - 0.5) * 16;
      const swirl =
        skinId === 'volcano'
          ? Math.max(0, Math.sin(u * 18 + Math.cos(v * 14) * 2.2) * 0.5 + 0.35)
          : skinId === 'ice_street'
            ? Math.max(0, Math.cos(u * 12 - Math.sin(v * 10) * 1.8) * 0.4 + 0.4)
            : 0.35;

      let r = lerpNum(meta.baseRgb[0], meta.highlightRgb[0], swirl) + grain;
      let g = lerpNum(meta.baseRgb[1], meta.highlightRgb[1], swirl) + grain * 0.7;
      let b = lerpNum(meta.baseRgb[2], meta.highlightRgb[2], swirl) + grain * 0.5;

      r = lerpNum(r, meta.seamBevelRgb[0], bevelMask * 0.55);
      g = lerpNum(g, meta.seamBevelRgb[1], bevelMask * 0.55);
      b = lerpNum(b, meta.seamBevelRgb[2], bevelMask * 0.55);

      r = lerpNum(r, meta.seamRgb[0], seamMask);
      g = lerpNum(g, meta.seamRgb[1], seamMask);
      b = lerpNum(b, meta.seamRgb[2], seamMask);

      const idx = (y * W + x) * 4;
      data[idx] = clamp255(r);
      data[idx + 1] = clamp255(g);
      data[idx + 2] = clamp255(b);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an exact 16x16m court albedo CanvasTexture (parquet planks OR painted street asphalt)
 * matching COURT_CONSTANTS markings millimeter-for-millimeter.
 */
export function createCourtSurfaceTexture(
  config: CourtConfig,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const S = 1024;
  const [canvas, ctx] = createCanvas(S, S);
  const rand = mulberry32(90210);
  const toPx = (m: number) => ((m + 8) / 16) * S;

  // Apron base
  ctx.fillStyle = config.surface.apronColor;
  ctx.fillRect(0, 0, S, S);

  // Subtle surface grain on apron
  for (let i = 0; i < 3600; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(rand() * S, rand() * S, 3, 3);
  }

  const cx0 = toPx(-7.2);
  const cz0 = toPx(-6.8);
  const cw = toPx(7.2) - cx0;
  const ch = toPx(7.2) - cz0;

  if (config.surface.isWoodParquet) {
    // Varnished maple hardwood planks inside boundary
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx0, cz0, cw, ch);
    ctx.clip();

    ctx.fillStyle = config.surface.courtColor;
    ctx.fillRect(cx0, cz0, cw, ch);

    const plankW = cw / 44;
    const plankH = ch / 12;
    for (let col = 0; col < 44; col++) {
      const px = cx0 + col * plankW;
      const offsetY = (col % 2) * (plankH * 0.5);
      for (let row = -1; row < 13; row++) {
        const py = cz0 + row * plankH + offsetY;
        const tone = (rand() - 0.5) * 24;
        const r = clamp255(202 + tone);
        const g = clamp255(144 + tone * 0.72);
        const b = clamp255(84 + tone * 0.45);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(px, py, plankW - 0.6, plankH - 0.7);

        // Subtle longitudinal wood grain streak
        ctx.fillStyle = 'rgba(92,50,18,0.06)';
        ctx.fillRect(px + plankW * 0.35, py, 1.2, plankH - 1);
      }
    }

    // Center court warm glossy polish sheen
    const sheen = ctx.createRadialGradient(toPx(0), toPx(-1.5), 20, toPx(0), toPx(-1.5), S * 0.45);
    sheen.addColorStop(0, 'rgba(255,238,200,0.14)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.04)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cx0, cz0, cw, ch);

    // Painted key (semi-transparent stain over parquet so wood grain still peeks through)
    ctx.globalAlpha = 0.86;
    ctx.fillStyle = config.surface.paintColor;
    ctx.fillRect(toPx(-2.35), cz0, toPx(2.35) - toPx(-2.35), toPx(-0.7) - cz0);
    ctx.beginPath();
    ctx.arc(toPx(0), toPx(-0.7), (1.8 / 16) * S, 0, Math.PI, false);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
  } else {
    // Painted acrylic street court
    ctx.fillStyle = config.surface.courtColor;
    ctx.fillRect(cx0, cz0, cw, ch);

    // Key box + top key semicircle
    ctx.fillStyle = config.surface.paintColor;
    ctx.fillRect(toPx(-2.35), cz0, toPx(2.35) - toPx(-2.35), toPx(-0.7) - cz0);
    ctx.beginPath();
    ctx.arc(toPx(0), toPx(-0.7), (1.8 / 16) * S, 0, Math.PI, false);
    ctx.fill();

    // Subtle acrylic grit & wear under rim
    const wearGrad = ctx.createRadialGradient(
      toPx(0),
      toPx(-5.25),
      8,
      toPx(0),
      toPx(-5.25),
      (2.4 / 16) * S,
    );
    wearGrad.addColorStop(0, 'rgba(0,0,0,0.16)');
    wearGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wearGrad;
    ctx.fillRect(cx0, cz0, cw, ch);

    if (config.surface.isWetAsphalt) {
      // Dark wet puddle patches reflecting overhead floodlights
      for (let i = 0; i < 8; i++) {
        const px = toPx((rand() - 0.5) * 11);
        const pz = toPx((rand() - 0.5) * 11);
        const pr = 40 + rand() * 75;
        const pg = ctx.createRadialGradient(px, pz, 4, px, pz, pr);
        pg.addColorStop(0, 'rgba(12,24,48,0.34)');
        pg.addColorStop(1, 'rgba(12,24,48,0)');
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, pz, pr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (let i = 0; i < 5200; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(cx0 + rand() * cw, cz0 + rand() * ch, 2.2, 2.2);
    }
  }

  // Crisp court markings
  const lw = (0.058 / 16) * S;
  ctx.strokeStyle = config.surface.lineColor;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer perimeter
  ctx.strokeRect(cx0, cz0, cw, ch);

  // Key box
  const kx0 = toPx(-2.35);
  const kx1 = toPx(2.35);
  const kz1 = toPx(-0.7);
  ctx.beginPath();
  ctx.moveTo(kx0, cz0);
  ctx.lineTo(kx0, kz1);
  ctx.lineTo(kx1, kz1);
  ctx.lineTo(kx1, cz0);
  ctx.stroke();

  // Paint ticks
  const tickLen = (0.22 / 16) * S;
  for (const tz of [-5.25, -4.15, -3.05, -1.95]) {
    const py = toPx(tz);
    ctx.beginPath();
    ctx.moveTo(kx0 - tickLen, py);
    ctx.lineTo(kx0, py);
    ctx.moveTo(kx1, py);
    ctx.lineTo(kx1 + tickLen, py);
    ctx.stroke();
  }

  // Free throw circle (solid outside key, dashed inside)
  const ftX = toPx(0);
  const ftY = toPx(-0.7);
  const ftR = (1.8 / 16) * S;
  ctx.beginPath();
  ctx.arc(ftX, ftY, ftR, 0, Math.PI, false);
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.arc(ftX, ftY, ftR, Math.PI, Math.PI * 2, false);
  ctx.stroke();
  ctx.restore();

  // Restricted arc under rim
  const rX = toPx(0);
  const rY = toPx(-5.25);
  const resR = (1.25 / 16) * S;
  ctx.beginPath();
  ctx.arc(rX, rY, resR, 0, Math.PI, false);
  ctx.stroke();

  // 3PT Arc & corner straight lines (matching COURT_CONSTANTS!)
  const threeR = 5.15;
  const cornerX = 4.95;
  const arcJoinZ = -5.25 + Math.sqrt(threeR * threeR - cornerX * cornerX);
  const startAng = Math.atan2(arcJoinZ - -5.25, cornerX);
  const endAng = Math.PI - startAng;
  const threeRPx = (threeR / 16) * S;

  ctx.strokeStyle = config.surface.threePtLineColor;
  ctx.lineWidth = lw * 1.12;
  ctx.beginPath();
  ctx.moveTo(toPx(cornerX), cz0);
  ctx.lineTo(toPx(cornerX), toPx(arcJoinZ));
  ctx.arc(rX, rY, threeRPx, startAng, endAng, false);
  ctx.lineTo(toPx(-cornerX), cz0);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an equirectangular sky & PMREM environment texture for any court theme.
 */
export function createCourtSkyEquirectTexture(config: CourtConfig): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const [canvas, ctx] = createCanvas(W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, config.sky.zenithColor);
  grad.addColorStop(0.38, config.sky.midSkyColor);
  grad.addColorStop(0.68, config.sky.horizonColor);
  grad.addColorStop(0.84, config.sky.groundBounceColor);
  grad.addColorStop(1.0, config.sky.groundBounceColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (config.sky.showStars) {
    const rand = mulberry32(4242);
    for (let i = 0; i < 240; i++) {
      const sx = rand() * W;
      const sy = rand() * H * 0.44;
      const alpha = (0.35 + rand() * 0.65) * (1 - sy / (H * 0.46));
      ctx.fillStyle = `rgba(226, 238, 255, ${alpha.toFixed(2)})`;
      const size = rand() > 0.85 ? 2 : 1.2;
      ctx.fillRect(sx, sy, size, size);
    }
  }

  if (config.sky.showSun || config.sky.showMoon) {
    const gx = W * 0.5;
    const gy = H * (config.sky.showMoon ? 0.34 : 0.62);
    const rad = config.sky.showMoon ? 48 : 96;
    const orb = ctx.createRadialGradient(gx, gy, 2, gx, gy, rad);
    orb.addColorStop(0, config.sky.sunColor);
    orb.addColorStop(0.35, config.sky.sunGlowColor);
    orb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = config.sky.showMoon ? 0.55 : 0.72;
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}
