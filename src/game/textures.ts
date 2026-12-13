import * as THREE from 'three';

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
  id: 'sunset' | 'concrete' | 'night' | 'rival';
  label: string;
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

export const JERSEY_KITS: Record<'sunset' | 'concrete' | 'night', JerseyKitConfig> = {
  sunset: {
    id: 'sunset',
    label: 'Закат #7',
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
};

export const RIVAL_KIT_CONFIG: JerseyKitConfig = {
  id: 'rival',
  label: 'Соперник #15',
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

export interface PlayerKitTextures {
  jersey: THREE.CanvasTexture;
  shorts: THREE.CanvasTexture;
  shoe: THREE.CanvasTexture;
}

export function createPlayerKitTextures(
  kit: JerseyKitConfig,
  maxAnisotropy: number,
): PlayerKitTextures {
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
  for (const fx of [jW * 0.40, jW * 0.50, jW * 0.60]) {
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
  jCtx.font = 'italic 800 176px "Barlow Condensed", "Arial Narrow", sans-serif';
  jCtx.lineJoin = 'round';
  jCtx.lineWidth = 14;
  jCtx.strokeStyle = kit.numberStroke;
  jCtx.strokeText(kit.numberText, jW * 0.5, jH * 0.52);
  jCtx.fillStyle = kit.numberFill;
  jCtx.fillText(kit.numberText, jW * 0.5, jH * 0.52);

  // Small crisp wordmark above back number
  jCtx.font = '700 28px "Barlow Condensed", sans-serif';
  jCtx.fillStyle = kit.trimSecondary;
  jCtx.fillText(kit.wordmark ?? 'STREET', jW * 0.5, jH * 0.24);

  // Front mini-number at edges (u = 0 / 1)
  jCtx.font = 'italic 800 84px "Barlow Condensed", sans-serif';
  jCtx.lineWidth = 7;
  jCtx.strokeText(kit.numberText, 0, jH * 0.46);
  jCtx.fillText(kit.numberText, 0, jH * 0.46);
  jCtx.strokeText(kit.numberText, jW, jH * 0.46);
  jCtx.fillText(kit.numberText, jW, jH * 0.46);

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
  shCtx.fillStyle = kit.shoeUpper;
  shCtx.fillRect(0, 0, shSize, shSize);
  shCtx.fillStyle = kit.shoeAccent;
  shCtx.beginPath();
  shCtx.moveTo(0, shSize * 0.50);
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
  shCtx.lineTo(shSize - 8, shSize * 0.20);
  shCtx.stroke();
  shCtx.setLineDash([]);

  // Crisp midsole bottom edge
  shCtx.fillStyle = '#f8fafc';
  shCtx.fillRect(0, shSize * 0.76, shSize, shSize * 0.24);
  shCtx.fillStyle = '#cbd5e1';
  shCtx.fillRect(0, shSize * 0.76, shSize, 4);

  const shoe = new THREE.CanvasTexture(shCanvas);
  shoe.colorSpace = THREE.SRGBColorSpace;
  shoe.anisotropy = maxAnisotropy;
  shoe.needsUpdate = true;

  return { jersey, shorts, shoe };
}
