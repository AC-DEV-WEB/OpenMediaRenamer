import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT_DIR } from './config.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

// Precompute CRC32 table for PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32Buf(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded box centered at (cx, cy) with half-extents (hx, hy) and radius r
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - hx + r;
  const qy = Math.abs(py - cy) - hy + r;
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

// Signed distance to a 2D triangle (counter-clockwise vertices)
function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;

  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const pq0t = clamp((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
  const pq1t = clamp((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
  const pq2t = clamp((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);

  const pq0x = v0x - e0x * pq0t, pq0y = v0y - e0y * pq0t;
  const pq1x = v1x - e1x * pq1t, pq1y = v1y - e1y * pq1t;
  const pq2x = v2x - e2x * pq2t, pq2y = v2y - e2y * pq2t;

  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = pq0x * pq0x + pq0y * pq0y;
  const d1 = pq1x * pq1x + pq1y * pq1y;
  const d2 = pq2x * pq2x + pq2y * pq2y;
  const minD = Math.min(d0, d1, d2);

  const c0 = s * (v0x * e0y - v0y * e0x);
  const c1 = s * (v1x * e1y - v1y * e1x);
  const c2 = s * (v2x * e2y - v2y * e2x);
  const minC = Math.min(c0, c1, c2);

  return -Math.sqrt(minD) * Math.sign(minC);
}

function blendPixel(baseR, baseG, baseB, baseA, overR, overG, overB, overA) {
  const aO = clamp(overA, 0, 1);
  const aB = clamp(baseA, 0, 1);
  const outA = aO + aB * (1 - aO);
  if (outA <= 0) return [0, 0, 0, 0];
  const outR = (overR * aO + baseR * aB * (1 - aO)) / outA;
  const outG = (overG * aO + baseG * aB * (1 - aO)) / outA;
  const outB = (overB * aO + baseB * aB * (1 - aO)) / outA;
  return [outR, outG, outB, outA];
}

/**
 * Renders the OpenMediaRenamer app icon (vibrant blue-cyan rounded square, dark inner slate frame,
 * film clapperboard header stripes, crisp white media play symbol & emerald rename indicator badge)
 */
function renderAppIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.15 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized [0..1] coordinates at pixel center
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;

      let r = 0, g = 0, b = 0, a = 0;

      // 1. Outer rounded tile background with diagonal blue -> cyan gradient
      const dOuter = sdRoundedBox(u, v, 0.5, 0.5, 0.46, 0.46, 0.21);
      const outerAlpha = 1 - smoothstep(-aa, aa, dOuter);

      if (outerAlpha > 0) {
        const gradT = clamp((u * 0.65 + v * 0.55), 0, 1);
        // Deep royal blue (#1d4ed8) -> electric blue (#3b82f6) -> cyan (#06b6d4)
        const bgR = 29 + (6 - 29) * gradT + 30 * (1 - Math.abs(gradT - 0.45));
        const bgG = 78 + (182 - 78) * gradT;
        const bgB = 216 + (212 - 216) * gradT;
        [r, g, b, a] = [bgR, bgG, bgB, outerAlpha];

        // 2. Inner dark slate media frame
        const dInner = sdRoundedBox(u, v, 0.5, 0.52, 0.34, 0.32, 0.10);
        const innerAlpha = 1 - smoothstep(-aa, aa, dInner);
        if (innerAlpha > 0) {
          [r, g, b, a] = blendPixel(r, g, b, a, 15, 23, 42, innerAlpha * 0.92);
        }

        // 3. Top clapperboard bar + diagonal stripes
        const dClap = sdRoundedBox(u, v, 0.5, 0.27, 0.34, 0.075, 0.05);
        const clapAlpha = (1 - smoothstep(-aa, aa, dClap)) * innerAlpha;
        if (clapAlpha > 0) {
          const stripeVal = Math.sin((u + v * 0.85) * Math.PI * 11);
          const isLightStripe = smoothstep(-0.15, 0.15, stripeVal);
          const sR = 30 + isLightStripe * 210;
          const sG = 41 + isLightStripe * 204;
          const sB = 59 + isLightStripe * 191;
          [r, g, b, a] = blendPixel(r, g, b, a, sR, sG, sB, clapAlpha * 0.95);
        }

        // 4. Center crisp white play triangle
        const dTri = sdTriangle(u, v, 0.41, 0.42, 0.41, 0.69, 0.65, 0.555) - 0.012;
        const triAlpha = 1 - smoothstep(-aa, aa, dTri);
        if (triAlpha > 0) {
          [r, g, b, a] = blendPixel(r, g, b, a, 248, 250, 252, triAlpha);
        }

        // 5. Bottom-right emerald "rename check" pill badge
        const dBadge = sdRoundedBox(u, v, 0.74, 0.75, 0.15, 0.15, 0.15);
        const badgeAlpha = 1 - smoothstep(-aa, aa, dBadge);
        if (badgeAlpha > 0) {
          [r, g, b, a] = blendPixel(r, g, b, a, 16, 185, 129, badgeAlpha);

          // Crisp white checkmark inside emerald badge
          // Segment 1: (0.675, 0.75) -> (0.725, 0.80)
          // Segment 2: (0.725, 0.80) -> (0.81, 0.695)
          const segDist = (ax, ay, bx, by) => {
            const pax = u - ax, pay = v - ay;
            const bax = bx - ax, bay = by - ay;
            const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
            return Math.hypot(pax - bax * h, pay - bay * h);
          };
          const dCheck = Math.min(
            segDist(0.678, 0.752, 0.724, 0.798),
            segDist(0.724, 0.798, 0.808, 0.698)
          ) - 0.024;
          const checkAlpha = 1 - smoothstep(-aa, aa, dCheck);
          if (checkAlpha > 0) {
            [r, g, b, a] = blendPixel(r, g, b, a, 255, 255, 255, checkAlpha);
          }
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(clamp(r, 0, 255));
      buf[idx + 1] = Math.round(clamp(g, 0, 255));
      buf[idx + 2] = Math.round(clamp(b, 0, 255));
      buf[idx + 3] = Math.round(clamp(a * 255, 0, 255));
    }
  }
  return buf;
}

/**
 * Packs multiple PNG buffers into a valid Windows multi-resolution .ICO file
 */
function buildIcoFromPngs(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // Reserved
  header.writeUInt16LE(1, 2);     // Type 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size; // width (0 means 256)
    dir[1] = size >= 256 ? 0 : size; // height
    dir[2] = 0;                      // palette
    dir[3] = 0;                      // reserved
    dir.writeUInt16LE(1, 4);         // color planes
    dir.writeUInt16LE(32, 6);        // bits per pixel
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

const SVG_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
  </defs>
  <rect x="10" y="10" width="236" height="236" rx="54" fill="url(#bg)"/>
  <rect x="42" y="50" width="172" height="164" rx="26" fill="#0f172a" fill-opacity="0.93"/>
  <clipPath id="clapClip">
    <rect x="42" y="50" width="172" height="38" rx="14"/>
  </clipPath>
  <g clip-path="url(#clapClip)">
    <rect x="42" y="50" width="172" height="38" fill="#1e293b"/>
    <path d="M55 88 L80 50 H104 L79 88 Z M108 88 L133 50 H157 L132 88 Z M161 88 L186 50 H210 L185 88 Z" fill="#e2e8f0"/>
  </g>
  <path d="M105 110 L166 145 L105 180 Z" fill="#f8fafc" stroke="#f8fafc" stroke-width="6" stroke-linejoin="round"/>
  <circle cx="190" cy="192" r="38" fill="#10b981"/>
  <path d="M173 193 L185 205 L208 179" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

export async function generateAllIcons() {
  await fs.mkdir(PUBLIC_DIR, { recursive: true });

  const sizesForIco = [16, 32, 48, 256];
  const icoEntries = sizesForIco.map((size) => ({
    size,
    png: encodeRgbaToPng(size, size, renderAppIconRgba(size))
  }));

  const icoBuffer = buildIcoFromPngs(icoEntries);
  const png192 = encodeRgbaToPng(192, 192, renderAppIconRgba(192));
  const png512 = encodeRgbaToPng(512, 512, renderAppIconRgba(512));

  await fs.writeFile(path.join(PUBLIC_DIR, 'favicon.ico'), icoBuffer);
  await fs.writeFile(path.join(PUBLIC_DIR, 'icon-192.png'), png192);
  await fs.writeFile(path.join(PUBLIC_DIR, 'icon-512.png'), png512);
  await fs.writeFile(path.join(PUBLIC_DIR, 'icon.svg'), SVG_ICON, 'utf8');

  const manifest = {
    name: 'OpenMediaRenamer',
    short_name: 'MediaRenamer',
    description: 'Gestionnaire et renommeur intelligent de films, séries et animés',
    start_url: '/',
    display: 'standalone',
    background_color: '#0d1117',
    theme_color: '#161b22',
    icons: [
      { src: '/favicon.ico', sizes: '16x16 32x32 48x48 256x256', type: 'image/x-icon' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }
    ]
  };

  await fs.writeFile(
    path.join(PUBLIC_DIR, 'manifest.webmanifest'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith('generate-icons.js')) {
  await generateAllIcons();
  console.log('Icônes générées avec succès dans public/ (favicon.ico, icon-192.png, icon-512.png, icon.svg, manifest.webmanifest)');
}
