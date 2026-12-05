import fs from 'node:fs/promises';
import path from 'node:path';
import { AUDIO_EXTENSIONS } from '@hrvatko-jukebox/shared';

const ALLOWED = new Set<string>(AUDIO_EXTENSIONS);

export async function walkAudioFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  await walk(dir, out);
  return out;
}

async function walk(dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).slice(1).toLowerCase();
      if (ALLOWED.has(ext)) out.push(full);
    }
  }
}

export function relativeParts(root: string, file: string): { relPath: string; relDir: string } {
  const relPath = path.relative(root, file).split(path.sep).join('/');
  const dir = path.posix.dirname(relPath);
  return { relPath, relDir: dir === '.' ? '' : dir };
}

export function fallbackNames(relPath: string): { title: string; artist: string } {
  const base = path.posix.basename(relPath);
  const title = base.replace(/\.[^.]+$/, '');
  const parent = path.posix.dirname(relPath);
  const artist = parent === '.' || parent === '' ? '' : path.posix.basename(parent);
  return { title, artist };
}
