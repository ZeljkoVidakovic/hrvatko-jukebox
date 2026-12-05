import fs from 'node:fs';
import path from 'node:path';
import { PRODUCT_NAME } from '@hrvatko-jukebox/shared';
import { loadConfig, type AppConfig } from './config.js';
import { openDatabase, type DB } from './db/index.js';
import { createLogger, type Logger } from './logger.js';
import { ensurePathDirs, resolvePaths, type AppPaths } from './paths.js';
import { LibraryService } from './services/library.js';
import { SettingsService } from './services/settings.js';

export interface BuildOptions {
  dataDir?: string;
  uploadsDir?: string;
  quiet?: boolean;
  config?: Partial<AppConfig>;
}

export interface HostContext {
  db: DB;
  paths: AppPaths;
  config: AppConfig;
  log: Logger;
  settings: SettingsService;
  library: LibraryService;
  hostId: string;
  version: string;
}

function readVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    if (pkg.version) return pkg.version;
  } catch {
    /* fall through */
  }
  return '0.1.0';
}

export function createContext(options: BuildOptions = {}): HostContext {
  const env = { ...process.env };
  if (options.dataDir) env.HJ_DATA_DIR = options.dataDir;
  if (options.uploadsDir) env.HJ_UPLOADS_DIR = options.uploadsDir;
  const paths = resolvePaths(env);
  ensurePathDirs(paths);
  const config = { ...loadConfig(env), ...options.config };
  const log = createLogger(options.quiet ? null : paths.logsDir, options.quiet === true);
  const db = openDatabase(paths.dbPath);
  const settings = new SettingsService(db);
  const legacy = path.join(paths.dataDir, 'host.json');
  let legacyId: string | null = null;
  if (fs.existsSync(legacy)) {
    try {
      legacyId = (JSON.parse(fs.readFileSync(legacy, 'utf8')) as { hostId?: string }).hostId ?? null;
    } catch {
      legacyId = null;
    }
  }
  const hostId = settings.ensureHostId(legacyId);
  const library = new LibraryService(db, paths.artDir, log, config.disableWatch || env.HJ_DISABLE_WATCH === '1');
  library.watchAll();
  return { db, paths, config, log, settings, library, hostId, version: readVersion() };
}

export function helloFrom(ctx: HostContext) {
  const hash = ctx.settings.raw('admin_password_hash');
  return {
    hostId: ctx.hostId,
    name: PRODUCT_NAME,
    version: ctx.version,
    partyMode: ctx.settings.get('party_mode'),
    joinLocked: ctx.settings.get('join_locked'),
    setupRequired: !hash,
  };
}
