import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/host/test/fixtures/audio');
const czech = path.join(root, 'Češka');
const sibenik = path.join(root, 'Šibenik');
fs.mkdirSync(czech, { recursive: true });
fs.mkdirSync(sibenik, { recursive: true });

function ffmpeg(args: string[]): void {
  const bin = process.env.FFMPEG_PATH || 'ffmpeg';
  const result = spawnSync(bin, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed: ${args.join(' ')}`);
  }
}

const silent = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.3'];

ffmpeg([
  ...silent,
  '-c:a',
  'libmp3lame',
  '-q:a',
  '9',
  '-metadata',
  'title=Cesarić',
  '-metadata',
  'artist=Arsen Dedić',
  '-metadata',
  'album=Cesarica',
  '-metadata',
  'genre=Pop',
  path.join(czech, 'Cesarić - Cesarica.mp3'),
]);

ffmpeg([
  ...silent,
  '-c:a',
  'flac',
  '-metadata',
  'TITLE=Đak',
  '-metadata',
  'ARTIST=Šibenik band',
  '-metadata',
  'ALBUM=Grad',
  path.join(sibenik, 'đak.flac'),
]);

ffmpeg([
  ...silent,
  '-c:a',
  'aac',
  '-metadata',
  'title=Plain song',
  '-metadata',
  'artist=Test Artist',
  '-metadata',
  'album=Plain',
  path.join(root, 'plain.m4a'),
]);

ffmpeg([
  '-f',
  'lavfi',
  '-i',
  'color=c=0xC45C26:s=32x32',
  '-frames:v',
  '1',
  path.join(czech, 'cover.jpg'),
]);

console.log(`Fixtures written to ${root}`);
