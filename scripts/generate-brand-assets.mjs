import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });

// Master colors tuned to theme.css Light mode tokens (--accent: #1E1B4B, --accent-text: #FFFFFF, middle node: #A5B4FC)
const TILE = '#1E1B4B';
const GLYPH = '#FFFFFF';
const NODE = '#A5B4FC';

const masterSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="16" fill="${TILE}"/>
  <path d="M22 16V48M22 16H44M22 32H38M22 48H44" stroke="${GLYPH}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="44" cy="16" r="4.5" fill="${GLYPH}"/>
  <circle cx="38" cy="32" r="4.5" fill="${NODE}"/>
  <circle cx="44" cy="48" r="4.5" fill="${GLYPH}"/>
</svg>`;

const smallVariantSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="${TILE}"/>
  <path d="M21 14V50M21 14H45M21 32H39M21 50H45" stroke="${GLYPH}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="46" cy="14" r="6" fill="${GLYPH}"/>
  <circle cx="40" cy="32" r="6" fill="${NODE}"/>
  <circle cx="46" cy="50" r="6" fill="${GLYPH}"/>
</svg>`;

// Full-bleed square for apple-touch-icon (no rounded corners, no transparency)
const appleTouchSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" fill="${TILE}"/>
  <path d="M22 16V48M22 16H44M22 32H38M22 48H44" stroke="${GLYPH}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="44" cy="16" r="4.5" fill="${GLYPH}"/>
  <circle cx="38" cy="32" r="4.5" fill="${NODE}"/>
  <circle cx="44" cy="48" r="4.5" fill="${GLYPH}"/>
</svg>`;

// Maskable icon (512x512): full-bleed background, glyph scaled safely inside central 80%
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" fill="${TILE}"/>
  <g transform="translate(32 32) scale(0.76) translate(-33 -32)">
    <path d="M22 16V48M22 16H44M22 32H38M22 48H44" stroke="${GLYPH}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="44" cy="16" r="4.5" fill="${GLYPH}"/>
    <circle cx="38" cy="32" r="4.5" fill="${NODE}"/>
    <circle cx="44" cy="48" r="4.5" fill="${GLYPH}"/>
  </g>
</svg>`;

// OG Image (1200x630): Tile + EdgeCase wordmark on the app's soft Daylight background
const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#BFE3FF"/>
      <stop offset="100%" stop-color="#EAF3FF"/>
    </linearGradient>
    <radialGradient id="orb1" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#7DB7FF" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#7DB7FF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="orb2" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#7EE8D1" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#7EE8D1" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="240" cy="130" r="320" fill="url(#orb1)"/>
  <circle cx="980" cy="510" r="320" fill="url(#orb2)"/>
  <rect x="96" y="96" width="1008" height="438" rx="44" fill="rgba(255,255,255,0.68)" stroke="rgba(255,255,255,0.9)" stroke-width="2"/>
  <g transform="translate(172 215) scale(3.125)">
    <rect width="64" height="64" rx="16" fill="${TILE}"/>
    <path d="M22 16V48M22 16H44M22 32H38M22 48H44" stroke="${GLYPH}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="44" cy="16" r="4.5" fill="${GLYPH}"/>
    <circle cx="38" cy="32" r="4.5" fill="${NODE}"/>
    <circle cx="44" cy="48" r="4.5" fill="${GLYPH}"/>
  </g>
  <text x="424" y="308" fill="#1E1B4B" font-family="Plus Jakarta Sans, Segoe UI, Arial, sans-serif" font-size="88" font-weight="800" letter-spacing="-2">EdgeCase</text>
  <text x="428" y="376" fill="#4B5575" font-family="Plus Jakarta Sans, Segoe UI, Arial, sans-serif" font-size="32" font-weight="600">Solve in order. Curated DSA &amp; System Design.</text>
</svg>`;

function buildIco(pngBuffers) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, data } of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.data)]);
}

async function main() {
  // 1. favicon.svg (small-size variant)
  fs.writeFileSync(path.join(publicDir, 'favicon.svg'), `${smallVariantSvg}\n`, 'utf8');

  // 2. favicon.ico (16, 32, 48 px embedded PNGs)
  const icoSizes = [16, 32, 48];
  const icoPngs = [];
  for (const size of icoSizes) {
    const data = await sharp(Buffer.from(smallVariantSvg))
      .resize(size, size)
      .png()
      .toBuffer();
    icoPngs.push({ size, data });
  }
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), buildIco(icoPngs));

  // 3. apple-touch-icon.png (180x180 opaque square)
  await sharp(Buffer.from(appleTouchSvg))
    .resize(180, 180)
    .flatten({ background: TILE })
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'apple-touch-icon.png'));

  // 4. icon-192.png (192x192 rounded tile, transparent corners)
  await sharp(Buffer.from(masterSvg))
    .resize(192, 192)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'icon-192.png'));

  // 5. icon-512.png (512x512 rounded tile, transparent corners)
  await sharp(Buffer.from(masterSvg))
    .resize(512, 512)
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'icon-512.png'));

  // 6. icon-maskable-512.png (512x512 full-bleed safe zone)
  await sharp(Buffer.from(maskableSvg))
    .resize(512, 512)
    .flatten({ background: TILE })
    .png({ compressionLevel: 9 })
    .toFile(path.join(publicDir, 'icon-maskable-512.png'));

  // 7. og-image.png (1200x630 under 300 KB)
  await sharp(Buffer.from(ogSvg))
    .resize(1200, 630)
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(publicDir, 'og-image.png'));

  const generated = [
    'favicon.svg',
    'favicon.ico',
    'apple-touch-icon.png',
    'icon-192.png',
    'icon-512.png',
    'icon-maskable-512.png',
    'og-image.png'
  ];
  for (const file of generated) {
    const stat = fs.statSync(path.join(publicDir, file));
    console.log(`${file}: ${stat.size} bytes`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
