import { DEFAULT_PORT } from '@hrvatko-jukebox/shared';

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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const raw = env.HJ_PORT || env.PORT || String(DEFAULT_PORT);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return {
    port,
    host: env.HJ_HOST || '0.0.0.0',
    version: env.npm_package_version || '0.1.0',
    mpvPath: env.MPV_PATH || 'mpv',
    ffmpegPath: env.FFMPEG_PATH || 'ffmpeg',
    playerBin: env.PLAYER_BIN || null,
    disableMdns: env.HJ_DISABLE_MDNS === '1',
    disableTray: env.HJ_DISABLE_TRAY === '1' || process.platform !== 'win32',
    disableWatch: env.HJ_DISABLE_WATCH === '1',
  };
}
