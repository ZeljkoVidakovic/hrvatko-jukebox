import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppPaths {
  dataDir: string;
  uploadsDir: string;
  dbPath: string;
  artDir: string;
  radioIconsDir: string;
  logsDir: string;
  certDir: string;
  mpvSocket: string;
  webDist: string | null;
  backupsDir: string;
  productImagesDir: string;
  sponsorImagesDir: string;
  venueDir: string;
}

function windowsAppData(env: NodeJS.ProcessEnv, home: string): string {
  if (env.APPDATA) return env.APPDATA;
  return path.join(home, 'AppData', 'Roaming');
}

function linuxDataRoot(env: NodeJS.ProcessEnv, home: string): string {
  return env.XDG_DATA_HOME || path.join(home, '.local', 'share');
}

/**
 * Data lives in %APPDATA%\\HrvatkoJukebox on Windows.
 * On Linux (dev/CI) the equivalent is $XDG_DATA_HOME/HrvatkoJukebox
 * or ~/.local/share/HrvatkoJukebox. Both are overridden by HJ_DATA_DIR
 * and HJ_UPLOADS_DIR.
 */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, override?: Partial<AppPaths>): AppPaths {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const root =
    process.platform === 'win32' ? windowsAppData(env, home) : linuxDataRoot(env, home);
  const dataDir = override?.dataDir || env.HJ_DATA_DIR || path.join(root, 'HrvatkoJukebox');
  const uploadsDir =
    override?.uploadsDir ||
    env.HJ_UPLOADS_DIR ||
    path.join(home, 'Music', 'HrvatkoJukebox', 'Uploads');
  const mpvSocket =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\hrvatko-jukebox-mpv-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
      : path.join(dataDir, 'mpv.sock');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webCandidate = path.resolve(here, '../../web/dist');
  return {
    dataDir,
    uploadsDir,
    dbPath: path.join(dataDir, 'hrvatko-jukebox.db'),
    artDir: path.join(dataDir, 'art'),
    radioIconsDir: path.join(dataDir, 'radio-icons'),
    logsDir: path.join(dataDir, 'logs'),
    certDir: path.join(dataDir, 'certs'),
    mpvSocket,
    webDist: fs.existsSync(path.join(webCandidate, 'index.html')) ? webCandidate : null,
    backupsDir: path.join(dataDir, 'backups'),
    productImagesDir: path.join(dataDir, 'product-images'),
    sponsorImagesDir: path.join(dataDir, 'sponsor-images'),
    venueDir: path.join(dataDir, 'venue'),
  };
}

export function ensurePathDirs(paths: AppPaths): void {
  for (const dir of [
    paths.dataDir,
    paths.uploadsDir,
    paths.artDir,
    paths.radioIconsDir,
    paths.logsDir,
    paths.backupsDir,
    paths.productImagesDir,
    paths.sponsorImagesDir,
    paths.venueDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
