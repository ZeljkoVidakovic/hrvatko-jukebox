import { DEFAULT_PORT } from '@hrvatko-jukebox/shared';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostVersion } from './version.js';

/**
 * The Windows package keeps mpv.exe and ffmpeg.exe in <install>\bin, and the
 * host runs from <install>\app\host\dist. Use those copies when no explicit
 * path is set, so every launcher (shortcut, Startup entry, tray, console) finds them.
 */
function bundledBinary(name: string): string | null {
  if (process.platform !== 'win32') return null;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, '..', '..', '..', 'bin', `${name}.exe`);
  return fs.existsSync(candidate) ? candidate : null;
}

export interface AppConfig {
  port: number;
  host: string;
  version: string;
  mpvPath: string;
  ffmpegPath: string;
  playerBin: string | null;
  disableMdns: boolean;
  disableTray: boolean;
  disableWatch: boolean;
}

/** FFMPEG_PATH, else the copy bundled with the Windows package, else ffmpeg on PATH. */
export function ffmpegBinary(env: NodeJS.ProcessEnv = process.env): string {
  return env.FFMPEG_PATH || bundledBinary('ffmpeg') || 'ffmpeg';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const raw = env.HJ_PORT || env.PORT || String(DEFAULT_PORT);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return {
    port,
    host: env.HJ_HOST || '0.0.0.0',
    version: hostVersion(),
    mpvPath: env.MPV_PATH || bundledBinary('mpv') || 'mpv',
    ffmpegPath: ffmpegBinary(env),
    playerBin: env.PLAYER_BIN || null,
    disableMdns: env.HJ_DISABLE_MDNS === '1',
    disableTray: env.HJ_DISABLE_TRAY === '1' || process.platform !== 'win32',
    disableWatch: env.HJ_DISABLE_WATCH === '1',
  };
}
