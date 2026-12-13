import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve(process.cwd(), 'public/textures');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Minimal Fast PNG Encoder (RGBA8, zero external dependencies)
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = data.length;
  const out = Buffer.alloc(12 + len);
  out.writeUInt32BE(len, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  out.writeUInt32BE(crc, 8 + len);
  return out;
}

function encodePngRgba(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0; // filter type 0 (None)
    const src = y * stride;
    raw.set(rgba.subarray(src, src + stride), dst + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function writePng(name, width, height, rgba) {
  const buf = encodePngRgba(width, height, rgba);
  fs.writeFileSync(path.join(OUT_DIR, name), buf);
}

// ---------------------------------------------------------------------------
// Fast Deterministic Noise & Math Helpers
// ---------------------------------------------------------------------------
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2i(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x, y, periodX, periodY, seed) {
  const ix0 = Math.floor(x);
  const iy0 = Math.floor(y);
  const fx = x - ix0;
  const fy = y - iy0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const wx0 = periodX > 0 ? ((ix0 % periodX) + periodX) % periodX : ix0;
  const wy0 = periodY > 0 ? ((iy0 % periodY) + periodY) % periodY : iy0;
  const wx1 = periodX > 0 ? (wx0 + 1) % periodX : ix0 + 1;
  const wy1 = periodY > 0 ? (wy0 + 1) % periodY : iy0 + 1;

  const n00 = hash2i(wx0, wy0, seed);
  const n10 = hash2i(wx1, wy0, seed);
  const n01 = hash2i(wx0, wy1, seed);
  const n11 = hash2i(wx1, wy1, seed);
  return lerp(lerp(n00, n10, ux), lerp(n01, n11, ux), uy);
}

function fbmTileable(u, v, baseFreq, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2D(u * freq, v * freq, freq, freq, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function heightToNormalRgba(height, w, h, strength, tileable = true) {
  const out = new Uint8Array(w * h * 4);
  const sample = (x, y) => {
    const sx = tileable ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x));
    const sy = tileable ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y));
    return height[sy * w + sx];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);
      let nx = -dX * strength;
      let ny = dY * strength; // OpenGL Y+ up
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * w + x) * 4;
      out[idx] = clamp255((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = clamp255((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = clamp255((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function grayToRgba(gray, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = clamp255(gray[i] * 255);
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function setPixelBlend(rgba, w, h, x, y, r, g, b, a) {
  if (x < 0 || x >= w || y < 0 || y >= h) return;
  const idx = (y * w + x) * 4;
  const inv = 1 - a;
  rgba[idx] = clamp255(rgba[idx] * inv + r * a);
  rgba[idx + 1] = clamp255(rgba[idx + 1] * inv + g * a);
  rgba[idx + 2] = clamp255(rgba[idx + 2] * inv + b * a);
  rgba[idx + 3] = 255;
}

function drawAntiAliasedSegment(rgba, height, rough, w, h, x0, y0, x1, y1, thickness, color, rVal) {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - thickness));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + thickness));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - thickness));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + thickness));
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy || 1;
  const half = thickness * 0.5;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = clamp01(((x - x0) * dx + (y - y0) * dy) / lenSq);
      const px = x0 + t * dx;
      const py = y0 + t * dy;
      const dist = Math.hypot(x - px, y - py);
      const alpha = smoothstep(half + 0.9, half - 0.6, dist) * color[3];
      if (alpha > 0.01) {
        setPixelBlend(rgba, w, h, x, y, color[0], color[1], color[2], alpha);
        const p = y * w + x;
        height[p] = Math.min(1, height[p] + alpha * 0.08);
        rough[p] = lerp(rough[p], rVal, alpha * 0.75);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. COURT PBR TEXTURES (1024x1024): albedo + normal + roughness + ao
// ---------------------------------------------------------------------------
function generateCourt() {
  const S = 1024;
  const rgba = new Uint8Array(S * S * 4);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  const ao = new Float32Array(S * S);

  const toWorld = (px) => (px / S) * 16 - 8;
  const toPx = (m) => ((m + 8) / 16) * S;

  for (let y = 0; y < S; y++) {
    const wz = toWorld(y);
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const wx = toWorld(x);
      const u = x / S;
      const idx = y * S + x;

      const grit = fbmTileable(u, v, 48, 3, 101);
      const macro = fbmTileable(u, v, 6, 3, 202);
      const micro = hash2i(x, y, 303);

      const inCourt = wx >= -7.2 && wx <= 7.2 && wz >= -6.8 && wz <= 7.2;
      const distFt = Math.hypot(wx, wz - -0.70);
      const inKey =
        (wx >= -2.35 && wx <= 2.35 && wz >= -6.8 && wz <= -0.70) ||
        (wz >= -0.70 && distFt <= 1.80);

      let r, g, b, rgh, hVal, aoVal;
      if (!inCourt) {
        // Dark weathered concrete/asphalt apron
        const shade = 0.85 + grit * 0.25 + (micro - 0.5) * 0.10;
        r = 35 * shade;
        g = 41 * shade;
        b = 54 * shade;
        rgh = 0.86 + (grit - 0.5) * 0.14;
        hVal = 0.45 + grit * 0.35 + (micro - 0.5) * 0.15;
        aoVal = 0.92;
      } else if (inKey) {
        // Rich terracotta acrylic key
        const grad = 1.0 - Math.abs(wz + 3.5) * 0.02 + (macro - 0.5) * 0.10;
        r = (206 + (grit - 0.5) * 26) * grad;
        g = (85 + (grit - 0.5) * 16) * grad;
        b = (47 + (grit - 0.5) * 12) * grad;
        rgh = 0.56 + (grit - 0.5) * 0.16;
        hVal = 0.52 + grit * 0.18 + (micro - 0.5) * 0.06;
        aoVal = 0.98;
      } else {
        // Deep slate-blue painted acrylic slab
        const grad = 1.0 - Math.abs(wz) * 0.012 + (macro - 0.5) * 0.10;
        r = (45 + (grit - 0.5) * 14) * grad;
        g = (67 + (grit - 0.5) * 18) * grad;
        b = (96 + (grit - 0.5) * 20) * grad;
        rgh = 0.62 + (grit - 0.5) * 0.16;
        hVal = 0.52 + grit * 0.18 + (micro - 0.5) * 0.06;
        aoVal = 0.98;
      }

      // Worn sneaker polish & skid wear in the paint + under hoop + elbow
      const distRim = Math.hypot(wx, wz - -5.25);
      const rimWear = Math.exp(-(distRim * distRim) / 3.4);
      const ftWear = Math.exp(-((wx * wx) / 2.2 + ((wz + 0.7) * (wz + 0.7)) / 1.4));
      const wear = Math.max(rimWear * 0.8, ftWear * 0.55);
      if (inCourt && wear > 0.02) {
        const scuffNoise = fbmTileable(u, v, 16, 2, 404);
        const polish = wear * (0.45 + scuffNoise * 0.55);
        r *= 1 - polish * 0.11;
        g *= 1 - polish * 0.09;
        b *= 1 - polish * 0.07;
        rgh = lerp(rgh, 0.36, polish * 0.65);
        aoVal *= 1 - polish * 0.06;
      }

      // Perimeter curb AO shadow
      const edgeDist = Math.min(8 - Math.abs(wx), 8 - Math.abs(wz));
      if (edgeDist < 0.55) {
        aoVal *= 0.68 + 0.32 * smoothstep(0.0, 0.55, edgeDist);
      }

      rgba[idx * 4] = clamp255(r);
      rgba[idx * 4 + 1] = clamp255(g);
      rgba[idx * 4 + 2] = clamp255(b);
      rgba[idx * 4 + 3] = 255;
      height[idx] = hVal;
      rough[idx] = clamp01(rgh);
      ao[idx] = clamp01(aoVal);
    }
  }

  // Hairline asphalt cracks
  for (let c = 0; c < 11; c++) {
    let px = hash2i(c, 1, 801) * S;
    let py = hash2i(c, 2, 801) * S;
    let ang = hash2i(c, 3, 801) * Math.PI * 2;
    const segs = 12 + Math.floor(hash2i(c, 4, 801) * 14);
    for (let s = 0; s < segs; s++) {
      ang += (hash2i(c * 31 + s, 5, 801) - 0.5) * 0.85;
      const nx = px + Math.cos(ang) * (10 + hash2i(c * 17 + s, 6, 801) * 12);
      const ny = py + Math.sin(ang) * (10 + hash2i(c * 17 + s, 7, 801) * 12);
      const minX = Math.max(0, Math.floor(Math.min(px, nx) - 2));
      const maxX = Math.min(S - 1, Math.ceil(Math.max(px, nx) + 2));
      const minY = Math.max(0, Math.floor(Math.min(py, ny) - 2));
      const maxY = Math.min(S - 1, Math.ceil(Math.max(py, ny) + 2));
      const dx = nx - px;
      const dy = ny - py;
      const lenSq = dx * dx + dy * dy || 1;
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const t = clamp01(((xx - px) * dx + (yy - py) * dy) / lenSq);
          const dist = Math.hypot(xx - (px + t * dx), yy - (py + t * dy));
          if (dist < 1.35) {
            const k = smoothstep(1.35, 0.2, dist);
            const p = yy * S + xx;
            rgba[p * 4] = clamp255(rgba[p * 4] * (1 - k * 0.42));
            rgba[p * 4 + 1] = clamp255(rgba[p * 4 + 1] * (1 - k * 0.42));
            rgba[p * 4 + 2] = clamp255(rgba[p * 4 + 2] * (1 - k * 0.42));
            height[p] -= k * 0.28;
            rough[p] = lerp(rough[p], 0.94, k);
            ao[p] *= 1 - k * 0.32;
          }
        }
      }
      px = nx;
      py = ny;
    }
  }

  // Crisp court markings
  const lineCol = [247, 243, 234, 0.92];
  const lw = (0.058 / 16) * S;
  const cx0 = toPx(-7.2);
  const cx1 = toPx(7.2);
  const cz0 = toPx(-6.8);
  const cz1 = toPx(7.2);
  drawAntiAliasedSegment(rgba, height, rough, S, S, cx0, cz0, cx1, cz0, lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, cx1, cz0, cx1, cz1, lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, cx1, cz1, cx0, cz1, lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, cx0, cz1, cx0, cz0, lw, lineCol, 0.52);

  // Key box
  const kx0 = toPx(-2.35);
  const kx1 = toPx(2.35);
  const kz1 = toPx(-0.70);
  drawAntiAliasedSegment(rgba, height, rough, S, S, kx0, cz0, kx0, kz1, lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, kx1, cz0, kx1, kz1, lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, kx0, kz1, kx1, kz1, lw, lineCol, 0.52);

  // Paint ticks
  for (const tz of [-5.25, -4.15, -3.05, -1.95]) {
    const py = toPx(tz);
    const tl = (0.22 / 16) * S;
    drawAntiAliasedSegment(rgba, height, rough, S, S, kx0 - tl, py, kx0, py, lw, lineCol, 0.52);
    drawAntiAliasedSegment(rgba, height, rough, S, S, kx1, py, kx1 + tl, py, lw, lineCol, 0.52);
  }

  // Free throw circle
  const ftX = toPx(0);
  const ftY = toPx(-0.70);
  const ftR = (1.80 / 16) * S;
  const ftSegs = 64;
  for (let i = 0; i < ftSegs; i++) {
    const a0 = (i / ftSegs) * Math.PI * 2;
    const a1 = ((i + 1) / ftSegs) * Math.PI * 2;
    // Upper half (inside key, a in [PI, 2PI]) dashed
    if (a0 >= Math.PI && i % 2 === 1) continue;
    drawAntiAliasedSegment(
      rgba,
      height,
      rough,
      S,
      S,
      ftX + Math.cos(a0) * ftR,
      ftY + Math.sin(a0) * ftR,
      ftX + Math.cos(a1) * ftR,
      ftY + Math.sin(a1) * ftR,
      lw,
      lineCol,
      0.52,
    );
  }

  // Restricted arc under rim
  const rX = toPx(0);
  const rY = toPx(-5.25);
  const resR = (1.25 / 16) * S;
  for (let i = 0; i < 32; i++) {
    const a0 = (i / 32) * Math.PI;
    const a1 = ((i + 1) / 32) * Math.PI;
    drawAntiAliasedSegment(
      rgba,
      height,
      rough,
      S,
      S,
      rX + Math.cos(a0) * resR,
      rY + Math.sin(a0) * resR,
      rX + Math.cos(a1) * resR,
      rY + Math.sin(a1) * resR,
      lw,
      lineCol,
      0.52,
    );
  }

  // 3-Point arc & corner straight lines
  const threeR = 5.15;
  const cornerX = 4.95;
  const arcJoinZ = -5.25 + Math.sqrt(threeR * threeR - cornerX * cornerX);
  const startAng = Math.atan2(arcJoinZ - -5.25, cornerX);
  const endAng = Math.PI - startAng;
  drawAntiAliasedSegment(rgba, height, rough, S, S, toPx(cornerX), cz0, toPx(cornerX), toPx(arcJoinZ), lw, lineCol, 0.52);
  drawAntiAliasedSegment(rgba, height, rough, S, S, toPx(-cornerX), cz0, toPx(-cornerX), toPx(arcJoinZ), lw, lineCol, 0.52);
  const threeRPx = (threeR / 16) * S;
  const arcSegs = 72;
  for (let i = 0; i < arcSegs; i++) {
    const a0 = lerp(startAng, endAng, i / arcSegs);
    const a1 = lerp(startAng, endAng, (i + 1) / arcSegs);
    drawAntiAliasedSegment(
      rgba,
      height,
      rough,
      S,
      S,
      rX + Math.cos(a0) * threeRPx,
      rY + Math.sin(a0) * threeRPx,
      rX + Math.cos(a1) * threeRPx,
      rY + Math.sin(a1) * threeRPx,
      lw,
      lineCol,
      0.52,
    );
  }

  // Subtle speckles over lines so paint looks weathered into the asphalt
  for (let i = 0; i < 4500; i++) {
    const sx = Math.floor(hash2i(i, 11, 909) * S);
    const sy = Math.floor(hash2i(i, 12, 909) * S);
    const p = (sy * S + sx) * 4;
    rgba[p] = clamp255(rgba[p] * 0.92);
    rgba[p + 1] = clamp255(rgba[p + 1] * 0.92);
    rgba[p + 2] = clamp255(rgba[p + 2] * 0.92);
  }

  writePng('court_albedo.png', S, S, rgba);
  writePng('court_normal.png', S, S, heightToNormalRgba(height, S, S, 2.2, false));
  writePng('court_roughness.png', S, S, grayToRgba(rough, S, S));
  writePng('court_ao.png', S, S, grayToRgba(ao, S, S));
}

// ---------------------------------------------------------------------------
// 2. BASKETBALL PBR TEXTURES (1024x512): albedo + normal + roughness
// ---------------------------------------------------------------------------
function generateBasketball() {
  const W = 1024;
  const H = 512;
  const rgba = new Uint8Array(W * H * 4);
  const height = new Float32Array(W * H);
  const rough = new Float32Array(W * H);

  // Voronoi pebble grid (fast local cell neighborhood)
  const cellX = 180;
  const cellY = 90;

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const gy = v * cellY;
    const iy0 = Math.floor(gy);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const gx = u * cellX;
      const ix0 = Math.floor(gx);

      // Nearest Voronoi seed for realistic pebbled leather bumps
      let bestDistSq = 99;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(0, Math.min(cellY - 1, iy0 + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const nx = ((ix0 + dx) % cellX + cellX) % cellX;
          const jx = nx + 0.18 + hash2i(nx, ny, 501) * 0.64;
          const jy = ny + 0.18 + hash2i(nx, ny, 502) * 0.64;
          let ddx = gx - jx;
          if (ddx > cellX * 0.5) ddx -= cellX;
          if (ddx < -cellX * 0.5) ddx += cellX;
          const ddy = gy - jy;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < bestDistSq) bestDistSq = d2;
        }
      }
      const dist = Math.sqrt(bestDistSq);
      const pebble = clamp01(1 - dist / 0.56);
      const pebbleDome = Math.pow(pebble, 0.65);

      const leatherGrain = fbmTileable(u, v, 8, 2, 601);
      const theta = u * Math.PI * 2;

      // Distance to rubber channels in UV space
      const dEq = Math.abs(v - 0.5) * H;
      const dM1 = Math.min(Math.abs(u - 0.25), 1 - Math.abs(u - 0.25)) * W;
      const dM2 = Math.min(Math.abs(u - 0.75), 1 - Math.abs(u - 0.75)) * W;
      const ribA = Math.abs(v - (0.5 + 0.34 * Math.sin(theta * 2))) * H;
      const ribB = Math.abs(v - (0.5 + 0.34 * Math.sin(theta * 2 + Math.PI))) * H;

      // Approximate slope factor for sine ribs so seam width looks even
      const slopeA = Math.hypot(1, (0.34 * 2 * Math.PI * H / W) * Math.cos(theta * 2));
      const slopeB = Math.hypot(1, (0.34 * 2 * Math.PI * H / W) * Math.cos(theta * 2 + Math.PI));

      const seamDist = Math.min(dEq, dM1, dM2, ribA / slopeA, ribB / slopeB);
      const seamMask = smoothstep(5.4, 3.0, seamDist);
      const bevelMask = smoothstep(8.2, 5.2, seamDist) * (1 - seamMask);

      // Rich full-grain basketball leather color
      const baseR = 216 + (leatherGrain - 0.5) * 26 + pebbleDome * 22;
      const baseG = 91 + (leatherGrain - 0.5) * 14 + pebbleDome * 15;
      const baseB = 31 + (leatherGrain - 0.5) * 8 + pebbleDome * 7;

      let r = lerp(baseR, baseR + 24, bevelMask * 0.45);
      let g = lerp(baseG, baseG + 18, bevelMask * 0.45);
      let b = lerp(baseB, baseB + 12, bevelMask * 0.45);

      // Deep matte rubber channel
      r = lerp(r, 20, seamMask);
      g = lerp(g, 20, seamMask);
      b = lerp(b, 24, seamMask);

      const hVal = lerp(0.45 + pebbleDome * 0.50, 0.04, seamMask);
      const rghVal = lerp(0.56 - pebbleDome * 0.14 + (1 - leatherGrain) * 0.08, 0.92, seamMask);

      const idx = y * W + x;
      rgba[idx * 4] = clamp255(r);
      rgba[idx * 4 + 1] = clamp255(g);
      rgba[idx * 4 + 2] = clamp255(b);
      rgba[idx * 4 + 3] = 255;
      height[idx] = hVal;
      rough[idx] = clamp01(rghVal);
    }
  }

  writePng('ball_albedo.png', W, H, rgba);
  writePng('ball_normal.png', W, H, heightToNormalRgba(height, W, H, 3.4, true));
  writePng('ball_roughness.png', W, H, grayToRgba(rough, W, H));
}

// ---------------------------------------------------------------------------
// 3. BACKBOARD PBR TEXTURES (512x320): tempered glass + scratches + square
// ---------------------------------------------------------------------------
function generateBackboard() {
  const W = 512;
  const H = 320;
  const rgba = new Uint8Array(W * H * 4);
  const height = new Float32Array(W * H);
  const rough = new Float32Array(W * H);

  const sqW = (0.60 / 1.84) * W;
  const sqH = (0.47 / 1.08) * H;
  const sqX0 = (W - sqW) * 0.5;
  const sqX1 = sqX0 + sqW;
  const sqBottomFromBottom = (0.17 / 1.08) * H;
  const sqY1 = H - sqBottomFromBottom;
  const sqY0 = sqY1 - sqH;

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const idx = y * W + x;
      const scratch = fbmTileable(u, v, 14, 2, 701);
      const sheenDiag = Math.exp(-Math.pow((u * 1.2 + v * 0.65 - 0.55) / 0.14, 2));

      // Subtle green-blue tempered glass tint + diagonal sunset specular sheen
      let r = 216 + sheenDiag * 36;
      let g = 232 + sheenDiag * 20;
      let b = 242 + sheenDiag * 10;
      let a = 0.20 + sheenDiag * 0.14 + (scratch - 0.5) * 0.04;
      let hVal = 0.5 + (scratch - 0.5) * 0.04;
      let rghVal = 0.08 + scratch * 0.05;

      // Outer white enamel border
      const edgeDist = Math.min(x, W - 1 - x, y, H - 1 - y);
      if (edgeDist >= 4 && edgeDist <= 15) {
        r = 250;
        g = 248;
        b = 244;
        a = 0.95;
        hVal = 0.62;
        rghVal = 0.34;
      }

      // Red-orange shooter's square
      const onVert =
        ((x >= sqX0 && x <= sqX0 + 10) || (x >= sqX1 - 10 && x <= sqX1)) &&
        y >= sqY0 &&
        y <= sqY1;
      const onHoriz =
        ((y >= sqY0 && y <= sqY0 + 10) || (y >= sqY1 - 10 && y <= sqY1)) &&
        x >= sqX0 &&
        x <= sqX1;
      if (onVert || onHoriz) {
        r = 252;
        g = 72;
        b = 40;
        a = 0.96;
        hVal = 0.66;
        rghVal = 0.32;
      }

      // Subtle ball scuff smudge above rim center
      const dCenter = Math.hypot((x - W * 0.5) / 48, (y - (sqY1 - 24)) / 36);
      if (dCenter < 1.1) {
        const scuff = (1 - dCenter / 1.1) * (0.25 + scratch * 0.5);
        rghVal = Math.max(rghVal, 0.28 * scuff + 0.08);
        hVal -= scuff * 0.03;
      }

      rgba[idx * 4] = clamp255(r);
      rgba[idx * 4 + 1] = clamp255(g);
      rgba[idx * 4 + 2] = clamp255(b);
      rgba[idx * 4 + 3] = clamp255(a * 255);
      height[idx] = hVal;
      rough[idx] = clamp01(rghVal);
    }
  }

  writePng('backboard_albedo.png', W, H, rgba);
  writePng('backboard_normal.png', W, H, heightToNormalRgba(height, W, H, 1.4, false));
  writePng('backboard_roughness.png', W, H, grayToRgba(rough, W, H));
}

// ---------------------------------------------------------------------------
// 4. CHAIN-LINK FENCE PBR TEXTURES (256x256): albedo + alpha + normal
// ---------------------------------------------------------------------------
function generateChainlink() {
  const S = 256;
  const rgba = new Uint8Array(S * S * 4);
  const alpha = new Float32Array(S * S);
  const height = new Float32Array(S * S);
  const period = 64;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = y * S + x;
      const d1 = Math.min(((x - y) % period + period) % period, period - (((x - y) % period + period) % period)) / Math.SQRT2;
      const d2 = Math.min(((x + y) % period + period) % period, period - (((x + y) % period + period) % period)) / Math.SQRT2;
      const d = Math.min(d1, d2);
      const wireHalf = 2.6;
      const a = smoothstep(wireHalf + 0.9, wireHalf - 0.5, d);
      const wireProfile = clamp01(1 - (d / (wireHalf + 0.4)) ** 2);
      const grime = fbmTileable(x / S, y / S, 8, 2, 111);

      const lum = 175 + wireProfile * 55 + (grime - 0.5) * 24;
      rgba[idx * 4] = clamp255(lum * 0.96);
      rgba[idx * 4 + 1] = clamp255(lum * 0.99);
      rgba[idx * 4 + 2] = clamp255(lum * 1.04);
      rgba[idx * 4 + 3] = clamp255(a * 255);
      alpha[idx] = a;
      height[idx] = a * wireProfile * 0.85;
    }
  }

  writePng('chainlink_albedo.png', S, S, rgba);
  writePng('chainlink_alpha.png', S, S, grayToRgba(alpha, S, S));
  writePng('chainlink_normal.png', S, S, heightToNormalRgba(height, S, S, 3.2, true));
}

// ---------------------------------------------------------------------------
// 5. METAL WEAR PBR TEXTURES (512x512): normal + roughness
// ---------------------------------------------------------------------------
function generateMetal() {
  const S = 512;
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const idx = y * S + x;
      // Anisotropic brushed streaks + orange peel powder-coat
      const brush = fbmTileable(u * 0.25, v * 4, 8, 2, 222);
      const coat = fbmTileable(u, v, 32, 2, 223);
      const wear = fbmTileable(u, v, 5, 2, 224);
      height[idx] = coat * 0.45 + brush * 0.55;
      rough[idx] = clamp01(0.28 + coat * 0.14 + wear * 0.18);
    }
  }
  writePng('metal_normal.png', S, S, heightToNormalRgba(height, S, S, 1.5, true));
  writePng('metal_roughness.png', S, S, grayToRgba(rough, S, S));
}

// ---------------------------------------------------------------------------
// 6. WOOD BENCH PBR TEXTURES (512x512): albedo + normal + roughness
// ---------------------------------------------------------------------------
function generateWood() {
  const S = 512;
  const rgba = new Uint8Array(S * S * 4);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const idx = y * S + x;
      const warp = fbmTileable(u, v, 4, 3, 331) * 0.25;
      const ring = 0.5 + 0.5 * Math.sin((v * 22 + warp * 14) * Math.PI * 2);
      const fiber = fbmTileable(u * 0.2, v * 3.0, 16, 2, 332);
      const chip = fbmTileable(u, v, 9, 2, 333);

      const tone = 0.72 + ring * 0.24 + (fiber - 0.5) * 0.18;
      const wornEdge = chip > 0.72 ? (chip - 0.72) * 1.4 : 0;

      rgba[idx * 4] = clamp255(lerp(136 * tone, 178, wornEdge));
      rgba[idx * 4 + 1] = clamp255(lerp(81 * tone, 134, wornEdge));
      rgba[idx * 4 + 2] = clamp255(lerp(48 * tone, 94, wornEdge));
      rgba[idx * 4 + 3] = 255;

      height[idx] = ring * 0.45 + fiber * 0.55 - wornEdge * 0.25;
      rough[idx] = clamp01(0.68 + fiber * 0.16 + wornEdge * 0.16);
    }
  }

  writePng('wood_albedo.png', S, S, rgba);
  writePng('wood_normal.png', S, S, heightToNormalRgba(height, S, S, 2.0, true));
  writePng('wood_roughness.png', S, S, grayToRgba(rough, S, S));
}

// ---------------------------------------------------------------------------
// 7. BRAIDED NYLON NET PBR TEXTURES (256x256): albedo + normal
// ---------------------------------------------------------------------------
function generateNet() {
  const S = 256;
  const rgba = new Uint8Array(S * S * 4);
  const height = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const idx = y * S + x;
      const twistA = Math.sin((u * 14 + v * 14) * Math.PI * 2);
      const twistB = Math.sin((u * 14 - v * 14) * Math.PI * 2);
      const braid = 0.5 + 0.25 * twistA + 0.25 * twistB;
      const dirt = fbmTileable(u, v, 6, 2, 441);

      const base = 224 + braid * 26 - dirt * 18;
      rgba[idx * 4] = clamp255(base);
      rgba[idx * 4 + 1] = clamp255(base * 0.98);
      rgba[idx * 4 + 2] = clamp255(base * 0.93);
      rgba[idx * 4 + 3] = 255;
      height[idx] = braid;
    }
  }
  writePng('net_albedo.png', S, S, rgba);
  writePng('net_normal.png', S, S, heightToNormalRgba(height, S, S, 2.5, true));
}

// ---------------------------------------------------------------------------
// 8. FABRIC, SKIN & SNEAKER MICRO-DETAIL TEXTURES
// ---------------------------------------------------------------------------
function generateClothingAndSkin() {
  // Athletic Fabric (512x512)
  const FS = 512;
  const fH = new Float32Array(FS * FS);
  const fR = new Float32Array(FS * FS);
  for (let y = 0; y < FS; y++) {
    const v = y / FS;
    for (let x = 0; x < FS; x++) {
      const u = x / FS;
      const idx = y * FS + x;
      // Athletic mesh dimples + vertical cloth drape waves
      const gx = (x % 8) / 8 - 0.5;
      const gy = (y % 8) / 8 - 0.5;
      const pore = Math.exp(-(gx * gx + gy * gy) * 18);
      const weave = 0.5 + 0.5 * Math.sin(x * 1.57) * Math.sin(y * 1.57);
      const fold = 0.5 + 0.5 * Math.sin(u * Math.PI * 6 + fbmTileable(u, v, 4, 2, 551) * 1.8);
      fH[idx] = weave * 0.35 + fold * 0.45 - pore * 0.35;
      fR[idx] = clamp01(0.76 + pore * 0.14 + (1 - fold) * 0.08);
    }
  }
  writePng('fabric_normal.png', FS, FS, heightToNormalRgba(fH, FS, FS, 1.8, true));
  writePng('fabric_roughness.png', FS, FS, grayToRgba(fR, FS, FS));

  // Skin micro-pores (256x256)
  const SS = 256;
  const sH = new Float32Array(SS * SS);
  const sR = new Float32Array(SS * SS);
  for (let y = 0; y < SS; y++) {
    const v = y / SS;
    for (let x = 0; x < SS; x++) {
      const u = x / SS;
      const idx = y * SS + x;
      const fine = fbmTileable(u, v, 24, 2, 661);
      const soft = fbmTileable(u, v, 6, 2, 662);
      sH[idx] = fine * 0.6 + soft * 0.4;
      sR[idx] = clamp01(0.64 + (fine - 0.5) * 0.12 + (soft - 0.5) * 0.08);
    }
  }
  writePng('skin_normal.png', SS, SS, heightToNormalRgba(sH, SS, SS, 0.85, true));
  writePng('skin_roughness.png', SS, SS, grayToRgba(sR, SS, SS));

  // Sneaker leather / suede / stitched panels (256x256)
  const SH = 256;
  const shH = new Float32Array(SH * SH);
  const shR = new Float32Array(SH * SH);
  for (let y = 0; y < SH; y++) {
    const v = y / SH;
    for (let x = 0; x < SH; x++) {
      const u = x / SH;
      const idx = y * SH + x;
      const pebble = fbmTileable(u, v, 28, 2, 771);
      const stitch = Math.abs(v - 0.72) < 0.015 && (x % 12 < 6) ? 0.3 : 0;
      shH[idx] = pebble * 0.65 + stitch;
      shR[idx] = clamp01(0.46 + pebble * 0.20 - stitch * 0.12);
    }
  }
  writePng('shoe_normal.png', SH, SH, heightToNormalRgba(shH, SH, SH, 1.9, true));
  writePng('shoe_roughness.png', SH, SH, grayToRgba(shR, SH, SH));
}

// ---------------------------------------------------------------------------
// 9. SUNSET EQUIRECTANGULAR ENVIRONMENT & SKY TEXTURE (1024x512)
// ---------------------------------------------------------------------------
function generateSunsetEnv() {
  const W = 1024;
  const H = 512;
  const rgba = new Uint8Array(W * H * 4);

  const stops = [
    [0.0, [15, 20, 48]],
    [0.24, [35, 34, 72]],
    [0.40, [92, 50, 86]],
    [0.52, [196, 86, 80]],
    [0.62, [242, 136, 72]],
    [0.70, [255, 192, 106]],
    [0.76, [255, 212, 142]],
    [0.82, [108, 66, 56]],
    [1.0, [48, 36, 44]],
  ];

  const sampleStop = (v) => {
    for (let i = 0; i < stops.length - 1; i++) {
      const [v0, c0] = stops[i];
      const [v1, c1] = stops[i + 1];
      if (v >= v0 && v <= v1) {
        const t = (v - v0) / (v1 - v0);
        return [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t)];
      }
    }
    return stops[stops.length - 1][1];
  };

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const base = sampleStop(v);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const idx = (y * W + x) * 4;
      let r = base[0];
      let g = base[1];
      let b = base[2];

      // Cloud wisps
      const cloudN = fbmTileable(u, v, 6, 3, 991);
      if (v > 0.22 && v < 0.65 && cloudN > 0.54) {
        const cAmt = clamp01((cloudN - 0.54) * 2.8) * smoothstep(0.22, 0.36, v) * smoothstep(0.65, 0.50, v);
        const warmC = v > 0.44 ? [255, 178, 122] : [132, 92, 138];
        r = lerp(r, warmC[0], cAmt * 0.45);
        g = lerp(g, warmC[1], cAmt * 0.45);
        b = lerp(b, warmC[2], cAmt * 0.45);
      }

      // Glowing solar disc centered at u=0.5, v=0.66
      let du = Math.abs(u - 0.5);
      if (du > 0.5) du = 1 - du;
      const dv = (v - 0.66) * 0.5;
      const sDist = Math.hypot(du, dv);
      const halo = Math.exp(-(sDist * sDist) / 0.016);
      const core = Math.exp(-(sDist * sDist) / 0.0007);
      r += halo * 75 + core * 140;
      g += halo * 52 + core * 125;
      b += halo * 22 + core * 95;

      // Subtle stars near upper twilight zenith
      if (v < 0.26) {
        const star = hash2i(x, y, 1234);
        if (star > 0.9992) {
          const bStar = 215 * (1 - v / 0.26);
          r = Math.max(r, bStar);
          g = Math.max(g, bStar * 0.96);
          b = Math.max(b, bStar * 0.90);
        }
      }

      rgba[idx] = clamp255(r);
      rgba[idx + 1] = clamp255(g);
      rgba[idx + 2] = clamp255(b);
      rgba[idx + 3] = 255;
    }
  }

  writePng('sunset_env.png', W, H, rgba);
}

// ---------------------------------------------------------------------------
// 10. SOFT GLOW & RIBBON TRAIL TEXTURES
// ---------------------------------------------------------------------------
function generateVfxMaps() {
  // Soft radial glow (128x128)
  const S = 128;
  const glow = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const d = Math.hypot(dx, dy) * 2;
      const a = Math.pow(clamp01(1 - d), 1.8);
      const idx = (y * S + x) * 4;
      glow[idx] = 255;
      glow[idx + 1] = 255;
      glow[idx + 2] = 255;
      glow[idx + 3] = clamp255(a * 255);
    }
  }
  writePng('soft_glow.png', S, S, glow);

  // Ribbon trail texture (u = length head->tail, v = width profile)
  const RW = 128;
  const RH = 64;
  const rib = new Uint8Array(RW * RH * 4);
  for (let y = 0; y < RH; y++) {
    const vDist = Math.abs((y + 0.5) / RH - 0.5) * 2;
    const cross = Math.pow(clamp01(1 - vDist), 1.4);
    for (let x = 0; x < RW; x++) {
      const u = x / (RW - 1);
      const along = Math.pow(clamp01(1 - u), 1.25);
      const wisp = 0.78 + 0.22 * fbmTileable(u, y / RH, 6, 2, 888);
      const idx = (y * RW + x) * 4;
      rib[idx] = 255;
      rib[idx + 1] = clamp255(lerp(245, 165, u));
      rib[idx + 2] = clamp255(lerp(205, 65, u));
      rib[idx + 3] = clamp255(cross * along * wisp * 255);
    }
  }
  writePng('trail_ribbon.png', RW, RH, rib);
}

const t0 = Date.now();
generateCourt();
generateBasketball();
generateBackboard();
generateChainlink();
generateMetal();
generateWood();
generateNet();
generateClothingAndSkin();
generateSunsetEnv();
generateVfxMaps();
console.log(`Generated PBR textures in ${OUT_DIR} in ${Date.now() - t0}ms`);
