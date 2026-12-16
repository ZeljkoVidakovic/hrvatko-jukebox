import fs from 'node:fs';
import path from 'node:path';
import { PRODUCT_NAME } from '@hrvatko-jukebox/shared';
import { loadConfig, type AppConfig } from './config.js';
import { openDatabase, type DB } from './db/index.js';
import { createLogger, type Logger } from './logger.js';
import { ensurePathDirs, resolvePaths, type AppPaths } from './paths.js';
import { AuditLog } from './services/audit.js';
import { BackupService } from './services/backup.js';
import { BridgeService } from './services/bridge.js';
import { AuthService } from './services/auth.js';
import { CatalogService } from './services/catalog.js';
import { EventService } from './services/events.js';
import { FloorService } from './services/floor.js';
import { LiveHub } from './services/hub.js';
import { LedgerService } from './services/ledger.js';
import { LibraryService } from './services/library.js';
import { MembershipService } from './services/membership.js';
import { MessageService } from './services/messages.js';
import { createNotifier } from './services/native-notify.js';
import { listLanCandidates, NetService } from './services/net.js';
import { isJukeboxHost } from './util/ip.js';
import { NotificationService } from './services/notifications.js';
import { OrderingService } from './services/ordering.js';
import { OutputService } from './services/output.js';
import { PlayerService } from './services/player.js';
import { currentParty } from './services/party.js';
import { QueueService } from './services/queue.js';
import { RadioService } from './services/radio.js';
import { readModules } from './services/party.js';
import { reconcileV2 } from './services/reconcile.js';
import { SourceService } from './services/sources.js';
import { SponsorService } from './services/sponsors.js';
import { StaffService } from './services/staff.js';
import { StreamTokens } from './services/stream-token.js';
import { TokenService } from './services/tokens.js';
import { TvService } from './services/tvs.js';
import { UploadService } from './services/uploads.js';
import { SettingsService } from './services/settings.js';
import { BannedNamesService } from './services/banned-names.js';
import { ImportLinkService } from './services/import-link.js';
import { MdnsService } from './services/mdns.js';
import { ReadyState } from './services/ready.js';
import { hostVersion } from './version.js';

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
  staff: StaffService;
  membership: MembershipService;
  sources: SourceService;
  ledger: LedgerService;
  songTokens: TokenService;
  events: EventService;
  catalog: CatalogService;
  ordering: OrderingService;
  floor: FloorService;
  messages: MessageService;
  sponsors: SponsorService;
  notifications: NotificationService;
  backup: BackupService;
  net: NetService;
  output: OutputService;
  uploads: UploadService;
  tokens: StreamTokens;
  bridge: BridgeService;
  radio: RadioService;
  tvs: TvService;
  names: BannedNamesService;
  importer: ImportLinkService;
  mdns: MdnsService;
  ready: ReadyState;
  hostId: string;
  version: string;
  stopTimers: () => void;
}

function readVersion(): string {
  return hostVersion();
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
  const names = new BannedNamesService(db, audit);
  auth.attachBannedNames(names);
  const net = new NetService(settings, config.port);
  const hub = new LiveHub();
  reconcileV2(db);
  const staff = new StaffService(db, audit);
  const ledger = new LedgerService(db, settings, audit);
  const songTokens = new TokenService(db, settings, ledger, audit, hub);
  const sources = new SourceService(db, settings);
  const queue = new QueueService(db, settings, library, hub);
  queue.attachTokens({
    enabled: () => {
      const party = currentParty(db);
      return party ? readModules(party.modules).tokens : false;
    },
    balance: (userId) => ledger.tokenBalance(queue.partyId, userId),
    maxPaidPending: () => settings.event('max_paid_pending_per_user'),
    paidPending: (userId) => songTokens.paidPending(userId),
    priority: () => settings.event('paid_priority'),
    spend: (userId, itemId) => {
      ledger.tokenDelta({
        partyId: queue.partyId,
        userId,
        delta: -1,
        reason: 'spend',
        refType: 'queue_item',
        refId: String(itemId),
        actor: { type: 'guest', id: userId },
      });
    },
    refund: (userId, itemId, note) => {
      ledger.tokenDelta({
        partyId: queue.partyId,
        userId,
        delta: 1,
        reason: 'refund',
        refType: 'queue_item',
        refId: String(itemId),
        note,
        actor: { type: 'system', id: null },
      });
    },
  });
  const events = new EventService(db, settings, audit, hub, queue, ledger, songTokens);
  const catalog = new CatalogService(db, settings, audit, hub);
  const native = createNotifier();
  const notifications = new NotificationService(db, settings, hub, native);
  const ordering = new OrderingService(db, settings, ledger, catalog, hub, audit, notifications);
  const floor = new FloorService(db, ledger, hub);
  const messages = new MessageService(db, settings, hub, notifications);
  const sponsors = new SponsorService(db, settings, hub);
  const backup = new BackupService(db, paths.backupsDir);
  const membership = new MembershipService(db, settings, audit, hub, queue);
  events.registerCloseCheck((partyId) => {
    const tabs = db
      .prepare(`SELECT id, status FROM tabs WHERE party_id = ? AND status IN ('open', 'bill_requested')`)
      .all(partyId) as { id: number; status: string }[];
    const owing = tabs.filter((tab) => ledger.balance(tab.id) > 0).length;
    const bills = tabs.filter((tab) => tab.status === 'bill_requested').length;
    const pending = db
      .prepare(`SELECT count(*) AS n FROM token_purchases WHERE party_id = ? AND status = 'requested'`)
      .get(partyId) as { n: number };
    return [
      { code: 'open_tabs', count: owing },
      { code: 'bill_requested', count: bills },
      { code: 'token_purchases', count: pending.n },
    ];
  });
  const timer = setInterval(() => {
    try {
      songTokens.expireDue();
      notifications.escalate();
    } catch {
      /* a closed database during shutdown */
    }
  }, 60_000);
  timer.unref?.();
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
  queue.attachRadio({
    stop: () => radio.stop(),
    playFavourite: () => radio.playFavourite(),
  });
  const tvs = new TvService(db, hub);
  const importer = new ImportLinkService(library, settings, hub, log, readVersion());
  const ready = new ReadyState();
  const mdns = new MdnsService(log, config.disableMdns);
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
    staff,
    membership,
    sources,
    ledger,
    songTokens,
    events,
    catalog,
    ordering,
    floor,
    messages,
    sponsors,
    notifications,
    backup,
    net,
    output,
    uploads,
    tokens,
    bridge,
    radio,
    tvs,
    names,
    importer,
    mdns,
    ready,
    hostId,
    version: readVersion(),
    stopTimers: () => clearInterval(timer),
  };
}

export function publicSettings(ctx: HostContext) {
  return {
    partyMode: ctx.settings.get('party_mode'),
    joinLocked: ctx.settings.get('join_locked'),
    skipEnabled: ctx.settings.get('queue_skip_enabled') && ctx.settings.get('queue_skip_price_minor') > 0,
    skipPriceMinor: ctx.settings.get('queue_skip_price_minor'),
    guestsCanQueue: ctx.settings.get('guests_can_queue'),
    tokensEnabled: ctx.settings.get('token_price_minor') > 0,
    requireQrToJoin: ctx.settings.get('require_qr_to_join'),
    theme: ctx.settings.get('ui_theme'),
  };
}

export function easyUrls(ctx: HostContext): { pcUrl: string; mdnsUrl: string } {
  const port = ctx.settings.get('listen_port');
  const suffix = port === 80 ? '' : `:${port}`;
  const scheme = ctx.settings.get('https_enabled') ? 'https' : 'http';
  return {
    pcUrl: `${scheme}://hrvatkojukebox${suffix}`,
    mdnsUrl: `${scheme}://hrvatkojukebox.local${suffix}`,
  };
}

export function helloFrom(ctx: HostContext, request?: { ip?: string; hostname?: string; headers?: { host?: string } }) {
  const hash = ctx.settings.raw('admin_password_hash');
  const settings = publicSettings(ctx);
  const urls = easyUrls(ctx);
  const lanIps = listLanCandidates().map((item) => item.address);
  const hostHeader = request?.headers?.host ?? request?.hostname;
  return {
    hostId: ctx.hostId,
    name: PRODUCT_NAME,
    version: ctx.version,
    partyMode: settings.partyMode,
    joinLocked: settings.joinLocked,
    setupRequired: !hash,
    guestsCanQueue: settings.guestsCanQueue,
    tokensEnabled: settings.tokensEnabled,
    onHost: isJukeboxHost(request?.ip, hostHeader, lanIps),
    requireQrToJoin: settings.requireQrToJoin,
    trustThisPc: ctx.settings.get('trust_this_pc'),
    hasExistingData: ctx.auth.hasExistingData(),
    theme: settings.theme,
    listenPort: ctx.settings.get('listen_port'),
    adminUsername: ctx.auth.adminUsername(),
    ...urls,
  };
}
