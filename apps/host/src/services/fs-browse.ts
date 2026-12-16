import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AUDIO_EXTENSIONS } from '@hrvatko-jukebox/shared';
import { HttpError } from '../http/errors.js';

const AUDIO = new Set(AUDIO_EXTENSIONS.map((ext) => ext.toLowerCase()));
const HIDDEN = new Set(['$recycle.bin', 'system volume information', 'recovery', 'config.msi']);

export interface FsEntry {
  name: string;
  path: string;
  hasAudio?: boolean;
  shortcut?: boolean;
}

export interface FsList {
  path: string;
  parent: string | null;
  dirs: FsEntry[];
}

export function listHostFolders(folder?: string, platform = process.platform): FsList {
  if (!folder) return roots(platform);
  const resolved = safeResolve(folder);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new HttpError(404, 'NOT_FOUND', 'Directory not found');
  }
  const dirs = fs
    .readdirSync(resolved, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !isHidden(entry.name))
    .map((entry) => {
      const dirPath = path.join(resolved, entry.name);
      return { name: entry.name, path: dirPath, hasAudio: hasAudio(dirPath) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const parent = path.dirname(resolved);
  return { path: resolved, parent: parent === resolved ? null : parent, dirs };
}

function roots(platform: string): FsList {
  const dirs: FsEntry[] = [];
  const home = os.homedir();
  if (platform === 'win32') {
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`;
      if (fs.existsSync(drive)) dirs.push({ name: drive, path: drive });
    }
    addShortcut(dirs, 'Home', home);
    addShortcut(dirs, 'Desktop', path.join(home, 'Desktop'));
    addShortcut(dirs, 'Downloads', path.join(home, 'Downloads'));
    addShortcut(dirs, 'Music', path.join(home, 'Music'));
    addShortcut(dirs, 'OneDrive', path.join(home, 'OneDrive'));
  } else {
    dirs.push({ name: '/', path: '/' });
    addShortcut(dirs, 'Home', home);
    addShortcut(dirs, 'Music', path.join(home, 'Music'));
    addShortcut(dirs, 'Desktop', path.join(home, 'Desktop'));
    addShortcut(dirs, 'Downloads', path.join(home, 'Downloads'));
  }
  return { path: '', parent: null, dirs };
}

function addShortcut(dirs: FsEntry[], name: string, folder: string): void {
  if (!folder || !fs.existsSync(folder)) return;
  dirs.push({ name, path: folder, shortcut: true });
}

export function safeResolve(folder: string): string {
  const trimmed = folder.trim();
  if (!trimmed) throw new HttpError(400, 'VALIDATION', 'Path is required');
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//') || trimmed.startsWith('\\\\?\\')) {
    throw new HttpError(400, 'VALIDATION', 'That path is not allowed');
  }
  const resolved = path.resolve(trimmed);
  if (resolved.startsWith('\\\\') || resolved.startsWith('//')) {
    throw new HttpError(400, 'VALIDATION', 'That path is not allowed');
  }
  return resolved;
}

function isHidden(name: string): boolean {
  if (name.startsWith('.')) return true;
  return HIDDEN.has(name.toLowerCase());
}

function hasAudio(folder: string): boolean {
  try {
    const names = fs.readdirSync(folder);
    let seen = 0;
    for (const name of names) {
      const ext = path.extname(name).toLowerCase().replace('.', '');
      if (AUDIO.has(ext as (typeof AUDIO_EXTENSIONS)[number])) {
        seen += 1;
        if (seen >= 8) return true;
      }
    }
    return seen > 0;
  } catch {
    return false;
  }
}
