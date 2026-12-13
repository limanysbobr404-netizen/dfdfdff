import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve(process.cwd(), 'public');
fs.mkdirSync(OUT_DIR, { recursive: true });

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
    raw[dst] = 0;
    const src = y * stride;
    raw.set(rgba.subarray(src, src + stride), dst + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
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

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function renderIcon(size, maskable) {
  const rgba = new Uint8Array(size * size * 4);
  const cx = size * 0.5;
  const cy = size * 0.5;
  // Maskable keeps safe zone within inner 70% (~15% margin on each edge)
  const ballR = size * (maskable ? 0.30 : 0.35);
  const cornerR = maskable ? 0 : size * 0.21;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = (y * size + x) * 4;

      // Rounded rect mask for non-maskable icons
      let bgAlpha = 1;
      if (cornerR > 0) {
        const dxEdge = Math.max(0, Math.abs(x + 0.5 - cx) - (size * 0.5 - cornerR));
        const dyEdge = Math.max(0, Math.abs(y + 0.5 - cy) - (size * 0.5 - cornerR));
        const edgeDist = Math.hypot(dxEdge, dyEdge);
        bgAlpha = smoothstep(cornerR + 1.2, cornerR - 0.8, edgeDist);
      }

      // Rich sunset twilight background gradient + warm horizon glow
      let r = lerp(28, 12, ny * 0.85 + nx * 0.15);
      let g = lerp(38, 16, ny * 0.85 + nx * 0.15);
      let b = lerp(70, 30, ny * 0.85 + nx * 0.15);

      const dCenter = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const glow = Math.exp(-Math.pow(dCenter / (ballR * 1.45), 2));
      r += glow * 42;
      g += glow * 20;
      b += glow * 6;

      // Basketball disc
      const ballAlpha = smoothstep(ballR + 1.2, ballR - 1.0, dCenter);
      if (ballAlpha > 0.001) {
        const bx = (x + 0.5 - cx) / ballR;
        const by = (y + 0.5 - cy) / ballR;
        const bz = Math.sqrt(Math.max(0, 1 - bx * bx - by * by));

        // Realistic 3D sphere shading (key light upper-left)
        const lightDot = clamp01(-0.42 * bx - 0.52 * by + 0.74 * bz);
        const rimGlow = Math.pow(1 - bz, 2.6);

        let br = 152 + lightDot * 112 + rimGlow * 48;
        let bg = 54 + lightDot * 66 + rimGlow * 28;
        let bb = 16 + lightDot * 22 + rimGlow * 10;

        // Basketball channels: horizontal, vertical, and curved side ribs
        const seamW = 0.056;
        const dH = Math.abs(by);
        const dV = Math.abs(bx);
        const curveX = 0.52 - 0.24 * Math.cos(by * Math.PI * 0.86);
        const dCurve = Math.abs(Math.abs(bx) - curveX);
        const dSeam = Math.min(dH, dV, dCurve);
        const seamMask = smoothstep(seamW + 0.02, seamW - 0.015, dSeam);

        br = lerp(br, 24, seamMask);
        bg = lerp(bg, 22, seamMask);
        bb = lerp(bb, 28, seamMask);

        // Subtle gold rim highlight
        const rimRing = smoothstep(0.05, 0.0, Math.abs(dCenter - ballR * 0.985));
        br = lerp(br, 251, rimRing * 0.35);
        bg = lerp(bg, 191, rimRing * 0.35);
        bb = lerp(bb, 36, rimRing * 0.35);

        r = lerp(r, br, ballAlpha);
        g = lerp(g, bg, ballAlpha);
        b = lerp(b, bb, ballAlpha);
      }

      rgba[idx] = clamp255(r);
      rgba[idx + 1] = clamp255(g);
      rgba[idx + 2] = clamp255(b);
      rgba[idx + 3] = clamp255(bgAlpha * 255);
    }
  }

  return encodePngRgba(size, size, rgba);
}

fs.writeFileSync(path.join(OUT_DIR, 'pwa-192x192.png'), renderIcon(192, false));
fs.writeFileSync(path.join(OUT_DIR, 'pwa-512x512.png'), renderIcon(512, false));
fs.writeFileSync(path.join(OUT_DIR, 'pwa-maskable-512x512.png'), renderIcon(512, true));
fs.writeFileSync(path.join(OUT_DIR, 'apple-touch-icon.png'), renderIcon(180, false));
console.log('Generated PWA PNG icons in', OUT_DIR);
