import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { helloResponseSchema } from '@hrvatko-jukebox/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { createContext, helloFrom, type BuildOptions, type HostContext } from '../context.js';
import { certificateHosts, ensureCertificate } from '../https-cert.js';
import { acquireInstanceLock, acquireInstanceLockWithRetry } from '../instance-lock.js';
import { resolvePaths } from '../paths.js';
import { chooseJukeboxPort, choosePort } from '../listen.js';
import { openTrayUrl, startTray, type TrayController } from '../tray.js';
import { errorBody } from './errors.js';
import { registerAuth, type RouteRecord } from './hooks/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerBridgeRoutes } from './routes/bridge.js';
import { registerRadioRoutes } from './routes/radio.js';
import { registerLibraryRoutes } from './routes/library.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerV2Routes } from './routes/v2.js';
import { registerOutputRoutes } from './routes/output.js';
import { registerPlayerRoutes } from './routes/player.js';
import { registerQueueRoutes } from './routes/queue.js';
import { registerTvRoutes } from './routes/tv.js';
import { registerWebsocket } from './ws.js';

declare module 'fastify' {
  interface FastifyInstance {
    ctx: HostContext;
  }
}

export type { BuildOptions };

export async function buildServer(options: BuildOptions & { serveHttps?: boolean } = {}): Promise<FastifyInstance> {
  const ctx = createContext(options);
  if (!runningFromBuild() && !process.env.VITEST && !ctx.paths.webDist) ctx.net.useWebPort(5173);
  ctx.ready.mark('server');
  await ctx.player.start();
  ctx.ready.mark('player');
  await ctx.output.restore();
  ctx.output.start();
  const https =
    options.serveHttps && ctx.settings.get('https_enabled') ? await httpsCredentials(ctx) : undefined;
  const app = Fastify({ logger: false, bodyLimit: 6 * 1024 * 1024, ...(https ? { https } : {}) });
  await app.register(cors, {
    origin: ['capacitor://localhost', 'http://localhost', 'https://localhost'],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'x-admin-token', 'x-user-token', 'idempotency-key'],
  });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'ws:', 'wss:', 'http:', 'https:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: https ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    // Only ask browsers to upgrade to HTTPS when HTTPS is really served. Over plain
    // http on a LAN IP, upgrade-insecure-requests made Chrome fetch the scripts over
    // https, which failed and left a blank page.
    strictTransportSecurity: https ? undefined : false,
  });
  await app.register(multipart, { limits: { fileSize: 100 * 1024 * 1024, files: 1 } });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
    const params = new URLSearchParams(String(body));
    const parsed: Record<string, string> = {};
    for (const [key, value] of params) parsed[key] = value;
    done(null, parsed);
  });
  app.decorate('ctx', ctx);
  const routeTable: RouteRecord[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (opts) => {
    const methods = Array.isArray(opts.method) ? opts.method : [opts.method];
    const auth = opts.config?.auth ?? 'public';
    for (const method of methods) {
      if (method === 'HEAD') continue;
      routeTable.push({ method, url: opts.url, auth });
    }
  });
  registerAuth(app, ctx);
  registerPublicRoutes(app, ctx);
  registerV2Routes(app, ctx);
  registerAdminRoutes(app, ctx);

  app.setErrorHandler((error, _request, reply) => {
    const mapped = errorBody(error);
    if (mapped.status === 500) ctx.log.error('request failed', error);
    return reply.code(mapped.status).send(mapped.body);
  });

  app.get('/api/hello', { config: { auth: 'public' } }, async (request) =>
    helloResponseSchema.parse(helloFrom(ctx, request)),
  );
  app.get('/api/health', { config: { auth: 'public' } }, async (_request, reply) => {
    reply.header('access-control-allow-origin', '*');
    return ctx.ready.view();
  });
  app.get('/starting.html', { config: { auth: 'public' } }, async (_request, reply) => {
    const file = startingHtmlPath();
    if (!file) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    return reply.type('text/html; charset=utf-8').send(fs.readFileSync(file, 'utf8'));
  });
  registerLibraryRoutes(app, ctx);
  registerQueueRoutes(app, ctx);
  registerPlayerRoutes(app, ctx);
  registerOutputRoutes(app, ctx);
  registerMediaRoutes(app, ctx);
  await registerWebsocket(app, ctx);
  registerBridgeRoutes(app, ctx);
  registerRadioRoutes(app, ctx);
  registerTvRoutes(app, ctx);
  void kickoffLibraryScan(ctx);

  app.addHook('onClose', async () => {
    ctx.mdns.stop();
    ctx.radio.close();
    ctx.output.stop();
    ctx.library.close();
    await     ctx.player.stop();
    ctx.stopTimers();
    ctx.db.close();
  });

  if (ctx.paths.webDist && (runningFromBuild() || !process.env.VITEST)) {
    const root = ctx.paths.webDist;
    await app.register(fastifyStatic, { root });
    app.setNotFoundHandler((request, reply) => {
      const url = request.url.split('?')[0] ?? '';
      if (url.startsWith('/api') || url.startsWith('/ws')) {
        return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}

function runningFromBuild(): boolean {
  return fileURLToPath(import.meta.url).includes(`${path.sep}dist${path.sep}`);
}

function startingHtmlPath(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../../../packaging/windows/starting.html'),
    path.resolve(here, '../../../../../packaging/windows/starting.html'),
    path.resolve(here, '../../../starting.html'),
    path.resolve(process.cwd(), 'packaging/windows/starting.html'),
    path.resolve(process.cwd(), 'starting.html'),
  ];
  return candidates.find((file) => fs.existsSync(file)) ?? null;
}

async function kickoffLibraryScan(ctx: HostContext): Promise<void> {
  try {
    const roots = ctx.library.listRoots().filter((root) => root.enabled);
    if (roots.length === 0) {
      ctx.ready.mark('scan');
      return;
    }
    await Promise.all(roots.map((root) => ctx.library.scanRoot(root.id)));
  } catch (error) {
    ctx.log.warn('startup library scan failed', error);
  } finally {
    ctx.ready.mark('scan');
  }
}

async function httpsCredentials(ctx: HostContext): Promise<{ key: Buffer; cert: Buffer }> {
  const hosts = certificateHosts(ctx.net.candidates().map((item) => item.address));
  const material = await ensureCertificate(ctx.paths.certDir, hosts);
  return { key: Buffer.from(material.key), cert: Buffer.from(material.cert) };
}

export async function start(): Promise<void> {
  const early = resolvePaths();
  const restartWait = process.env.HJ_RESTART === '1' ? 10_000 : 0;
  const lock = restartWait
    ? await acquireInstanceLockWithRetry(early.dataDir, restartWait)
    : acquireInstanceLock(early.dataDir);
  if (process.env.HJ_RESTART) delete process.env.HJ_RESTART;
  if (!lock.ok) {
    console.error(`Hrvatko Jukebox is already running (pid ${lock.pid})`);
    process.exit(1);
  }
  let app: FastifyInstance;
  try {
    app = await buildServer({ serveHttps: true, dataDir: early.dataDir });
  } catch (error) {
    lock.release();
    throw error;
  }
  const { config, settings, log, paths, net } = app.ctx;

  const explicit = Boolean(process.env.HJ_PORT || process.env.PORT);
  const saved = settings.get('listen_port');
  const preferred = explicit ? config.port : saved || config.port;
  let tray: TrayController | null = null;
  let shuttingDown = false;
  // The Windows launcher (open-jukebox.vbs) reads this to open the right URL,
  // since the port can fall back past 8787 and HTTPS can be switched on.
  const urlFile = path.join(paths.dataDir, 'host-url.txt');

  const shutdown = async (code = 0, reason = 'unknown'): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`Hrvatko Jukebox shutting down (reason: ${reason})`);
    tray?.stop();
    fs.rmSync(urlFile, { force: true });
    try {
      await app.close();
    } catch (error) {
      log.error('shutdown failed', error);
    }
    lock.release();
    process.exit(code);
  };

  try {
    const port = explicit
      ? await choosePort(async (candidate) => {
          await app.listen({ port: candidate, host: config.host });
        }, preferred, 20)
      : await chooseJukeboxPort(async (candidate) => {
          await app.listen({ port: candidate, host: config.host });
        });
    settings.set('listen_port', port);
    net.setPort(port);
    const scheme = settings.get('https_enabled') ? 'https' : 'http';
    log.info(`Hrvatko Jukebox listening on ${scheme}://${config.host}:${port}`);
    if (!explicit && port !== 80) {
      log.info(`Port 80 was busy or not allowed; using ${port}. Open http://localhost:${port} or http://hrvatkojukebox:${port}`);
    }
    void app.ctx.mdns.start(port).catch((error) => log.warn('mDNS failed', error));
    try {
      fs.writeFileSync(urlFile, `${scheme}://localhost:${port}\n`);
    } catch (error) {
      log.warn('could not write host-url.txt', error);
    }
    void app.ctx.radio.maybeWeeklyRefetch().catch((error) => {
      log.warn('weekly radio refetch failed', error);
    });
    try {
      const loopbackOrigin = `${scheme}://localhost${port === 80 ? '' : `:${port}`}`;
      const publicOrigin = port === 80 ? `${scheme}://hrvatkojukebox` : `${scheme}://hrvatkojukebox:${port}`;
      tray = await startTray({
        disabled: config.disableTray,
        origin: publicOrigin,
        loopbackOrigin,
        tooltip: `Hrvatko Jukebox · ${loopbackOrigin}`,
        dataDir: paths.dataDir,
        log,
        starting: !app.ctx.ready.ready,
        openAdmin: () => {
          const minted = app.ctx.auth.mintLocalOpen(loopbackOrigin);
          openTrayUrl(minted.url);
        },
        onPlayPause: () => {
          if (app.ctx.player.view().state === 'playing') void app.ctx.player.pause();
          else void app.ctx.player.resume();
        },
        onNext: () => {
          void app.ctx.player.next();
        },
        onPrevious: () => {
          void app.ctx.player.previous();
        },
        onQuit: () => {
          void shutdown(0, 'tray quit');
        },
        getPartyMode: () => settings.get('party_mode'),
        setPartyMode: (mode) => {
          settings.set('party_mode', mode);
          if (mode === 'bar') settings.set('join_approval', 'on');
          if (mode === 'personal') settings.set('join_approval', 'off');
          app.ctx.hub.broadcast({
            type: 'settings.updated',
            settingsPublic: {
              partyMode: mode,
              joinLocked: settings.get('join_locked'),
              skipEnabled: settings.get('queue_skip_enabled') && settings.get('queue_skip_price_minor') > 0,
              skipPriceMinor: settings.get('queue_skip_price_minor'),
              guestsCanQueue: settings.get('guests_can_queue'),
              tokensEnabled: settings.get('token_price_minor') > 0,
              theme: settings.get('ui_theme'),
            },
          });
        },
      });
      const send = app.ctx.hub.broadcast.bind(app.ctx.hub);
      app.ctx.hub.broadcast = (message, audience) => {
        send(message, audience);
        if (message.type === 'settings.updated') tray?.syncMode(settings.get('party_mode'));
      };
      if (tray && app.ctx.ready.ready) tray.setReady();
      const readyWatch = setInterval(() => {
        if (!app.ctx.ready.ready) return;
        tray?.setReady();
        clearInterval(readyWatch);
      }, 400);
      readyWatch.unref?.();
    } catch (error) {
      // The tray is a convenience. A tray failure must not stop the jukebox.
      log.warn(`Tray failed to start. Use ${scheme}://localhost:${port}/host`, error);
    }
    // SIGHUP: console window closed; SIGBREAK: Ctrl+Break (Windows).
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
      process.on(signal, () => {
        void shutdown(0, signal);
      });
    }
  } catch (error) {
    fs.rmSync(urlFile, { force: true });
    try {
      await app.close();
    } catch (closeError) {
      log.error('shutdown after listen failure', closeError);
    }
    lock.release();
    throw error;
  }
}
