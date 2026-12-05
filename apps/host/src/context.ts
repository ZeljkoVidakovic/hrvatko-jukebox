import fs from 'node:fs';
import path from 'node:path';
import { PRODUCT_NAME } from '@hrvatko-jukebox/shared';
import { loadConfig, type AppConfig } from './config.js';
import { openDatabase, type DB } from './db/index.js';
import { createLogger, type Logger } from './logger.js';
import { ensurePathDirs, resolvePaths, type AppPaths } from './paths.js';
import { AuditLog } from './services/audit.js';
import { BridgeService } from './services/bridge.js';
import { AuthService } from './services/auth.js';
import { LiveHub } from './services/hub.js';
import { LibraryService } from './services/library.js';
import { NetService } from './services/net.js';
import { OutputService } from './services/output.js';
import { PlayerService } from './services/player.js';
import { QueueService } from './services/queue.js';
import { RadioService } from './services/radio.js';
import { StreamTokens } from './services/stream-token.js';
import { UploadService } from './services/uploads.js';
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
  queue: QueueService;
  player: PlayerService;
  hub: LiveHub;
  auth: AuthService;
  audit: AuditLog;
  net: NetService;
  output: OutputService;
  uploads: UploadService;
  tokens: StreamTokens;
  bridge: BridgeService;
  radio: RadioService;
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
  const audit = new AuditLog(db);
  const auth = new AuthService(db, settings, audit);
  const net = new NetService(settings, config.port);
  const hub = new LiveHub();
  const queue = new QueueService(db, settings, library, hub);
  const player = new PlayerService(hub, settings, log, {
    ipcPath: paths.mpvSocket,
    playerBin: config.playerBin,
    mpvPath: config.mpvPath,
    logFile: path.join(paths.logsDir, 'mpv.log'),
    disabled: env.HJ_DISABLE_PLAYER === '1',
  });
  queue.attachPlayer(player);
  player.attachQueue(queue);
  const output = new OutputService(player, settings, hub, path.join(paths.dataDir, 'tone.wav'));
  const uploads = new UploadService(library, settings, queue, hub, paths.uploadsDir);
  const tokens = new StreamTokens(settings);
  const bridge = new BridgeService(queue, player, settings, tokens, net, hub, config.port);
  player.attachBridge(bridge);
  const radio = new RadioService(db, settings, hub, queue, player, tokens, paths.radioIconsDir, readVersion());
  return {
    db,
    paths,
    config,
    log,
    settings,
    library,
    queue,
    player,
    hub,
    auth,
    audit,
    net,
    output,
    uploads,
    tokens,
    bridge,
    radio,
    hostId,
    version: readVersion(),
  };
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
