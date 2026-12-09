import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/host/package.json'));
const sharp = require('sharp');

const publicDir = path.join(root, 'apps/web/public');
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#1a1208"/>
  <rect x="10" y="8" width="44" height="48" rx="6" fill="#3a2412" stroke="#f5b942" stroke-width="2"/>
  <circle cx="32" cy="28" r="12" fill="#1a1208" stroke="#f5b942" stroke-width="2"/>
  <circle cx="32" cy="28" r="3" fill="#f5b942"/>
  <rect x="18" y="46" width="28" height="4" rx="2" fill="#f5b942"/>
</svg>
`;

fs.mkdirSync(publicDir, { recursive: true });
fs.mkdirSync(path.join(root, 'apps/host/assets'), { recursive: true });
fs.writeFileSync(path.join(publicDir, 'favicon.svg'), svg);

const sizes = [
  ['favicon-32.png', 32],
  ['apple-touch-icon.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
];
const pngs = new Map();
for (const [name, size] of sizes) {
  const buf = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();
  fs.writeFileSync(path.join(publicDir, name), buf);
  pngs.set(size, buf);
}
for (const size of [16, 48, 256]) {
  pngs.set(size, await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer());
}

function ico(images) {
  const count = images.length;
  const header = 6 + count * 16;
  let offset = header;
  const entries = [];
  const parts = [];
  for (const [size, data] of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    parts.push(data);
    offset += data.length;
  }
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(count, 4);
  return Buffer.concat([head, ...entries, ...parts]);
}

const icon = ico([16, 32, 48, 256].map((size) => [size, pngs.get(size)]));
fs.writeFileSync(path.join(root, 'packaging/windows/hrvatko-jukebox.ico'), icon);
fs.writeFileSync(path.join(root, 'apps/host/assets/tray.ico'), icon);
fs.writeFileSync(
  path.join(publicDir, 'site.webmanifest'),
  JSON.stringify(
    {
      name: 'Hrvatko Jukebox',
      short_name: 'Hrvatko',
      display: 'standalone',
      background_color: '#1a1208',
      theme_color: '#1a1208',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    },
    null,
    2,
  ),
);
console.log('icons written');
