import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + r * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = 255;
}

function renderFingerprintIcon(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  // Fill navy background #0B1F3A
  const bgR = 11, bgG = 31, bgB = 58;
  const fgR = 16, fgG = 185, fgB = 129; // #10B981
  const fg2R = 52, fg2G = 211, fg2B = 153; // #34D399 highlight

  const cx = size / 2;
  const cy = size / 2;
  const scale = maskable ? 0.56 : 0.72; // extra safe zone margin for maskable
  const outerR = (size / 2) * scale;
  const cornerR = maskable ? 0 : size * 0.2;

  const arcs = [
    { r: outerR * 0.92, start: -Math.PI * 0.85, end: -Math.PI * 0.08 },
    { r: outerR * 0.92, start: Math.PI * 0.12, end: Math.PI * 0.42 },
    { r: outerR * 0.72, start: -Math.PI * 1.05, end: Math.PI * 0.28 },
    { r: outerR * 0.72, start: Math.PI * 0.48, end: Math.PI * 0.78 },
    { r: outerR * 0.52, start: -Math.PI * 0.95, end: Math.PI * 0.52 },
    { r: outerR * 0.32, start: -Math.PI * 0.85, end: Math.PI * 0.72 },
    { r: outerR * 0.13, start: -Math.PI * 0.65, end: Math.PI * 0.85 },
  ];
  const strokeW = Math.max(2, size * (maskable ? 0.032 : 0.038));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      // Rounded rect alpha for non-maskable icons (opaque full square for maskable/iOS)
      if (!maskable && cornerR > 0) {
        const dx = Math.max(Math.abs(x - cx) - (cx - cornerR), 0);
        const dy = Math.max(Math.abs(y - cy) - (cy - cornerR), 0);
        const d = Math.hypot(dx, dy) - cornerR;
        if (d > 1) {
          rgba[idx + 3] = 0;
          continue;
        }
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
        rgba[idx + 3] = Math.round(255 * Math.max(0, Math.min(1, 0.5 - d)));
      } else {
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
        rgba[idx + 3] = 255;
      }

      // Subtle vertical radial glow behind mark
      const distCenter = Math.hypot(x - cx, y - cy);
      if (distCenter < outerR * 1.15) {
        const gFactor = Math.pow(1 - distCenter / (outerR * 1.15), 2) * 0.16;
        blendPixel(rgba, idx, 16, 185, 129, gFactor);
      }

      // Fingerprint arcs (slightly elongated vertically like a real thumbprint)
      const px = x - cx;
      const py = (y - cy) / 1.12;
      const r = Math.hypot(px, py);
      const angle = Math.atan2(py, px);

      for (const arc of arcs) {
        const dr = Math.abs(r - arc.r);
        if (dr <= strokeW * 0.8 + 1.5) {
          let inArc = false;
          for (const shift of [-Math.PI * 2, 0, Math.PI * 2]) {
            const a = angle + shift;
            if (a >= arc.start && a <= arc.end) {
              inArc = true;
              break;
            }
          }
          // Round caps
          let dCap = Infinity;
          if (!inArc) {
            const sX = arc.r * Math.cos(arc.start);
            const sY = arc.r * Math.sin(arc.start);
            const eX = arc.r * Math.cos(arc.end);
            const eY = arc.r * Math.sin(arc.end);
            dCap = Math.min(Math.hypot(px - sX, py - sY), Math.hypot(px - eX, py - eY));
          }
          const d = inArc ? dr : dCap;
          const cov = 1 - (d - strokeW * 0.5 + 0.5);
          if (cov > 0) {
            const t = Math.max(0, Math.min(1, (cy - y) / size + 0.5));
            blendPixel(
              rgba,
              idx,
              Math.round(fgR + (fg2R - fgR) * t),
              Math.round(fgG + (fg2G - fgG) * t),
              Math.round(fgB + (fg2B - fgB) * t),
              cov
            );
          }
        }
      }
    }
  }
  return encodePNG(size, size, rgba);
}

const outDir = path.resolve('public');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'pwa-192x192.png'), renderFingerprintIcon(192, false));
fs.writeFileSync(path.join(outDir, 'pwa-512x512.png'), renderFingerprintIcon(512, false));
fs.writeFileSync(path.join(outDir, 'pwa-maskable-512x512.png'), renderFingerprintIcon(512, true));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderFingerprintIcon(180, true));
console.log('Generated PWA PNG icons successfully.');
