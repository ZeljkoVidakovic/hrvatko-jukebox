import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { helloResponseSchema } from '@hrvatko-jukebox/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { createContext, helloFrom, type BuildOptions, type HostContext } from '../context.js';
import { errorBody } from './errors.js';
import { registerAuth, type RouteRecord } from './hooks/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerBridgeRoutes } from './routes/bridge.js';
import { registerRadioRoutes } from './routes/radio.js';
import { registerLibraryRoutes } from './routes/library.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerOutputRoutes } from './routes/output.js';
import { registerPlayerRoutes } from './routes/player.js';
import { registerQueueRoutes } from './routes/queue.js';
import { registerWebsocket } from './ws.js';

declare module 'fastify' {
  interface FastifyInstance {
    ctx: HostContext;
  }
}

export type { BuildOptions };

export async function buildServer(options: BuildOptions = {}): Promise<FastifyInstance> {
  const ctx = createContext(options);
  await ctx.player.start();
  await ctx.output.restore();
  ctx.output.start();
  const app = Fastify({ logger: false });
  await app.register(cors, {
    origin: ['capacitor://localhost', 'http://localhost', 'https://localhost'],
    allowedHeaders: ['content-type', 'authorization', 'x-admin-token', 'x-user-token'],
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
  registerAdminRoutes(app, ctx);

  app.setErrorHandler((error, _request, reply) => {
    const mapped = errorBody(error);
    if (mapped.status === 500) ctx.log.error('request failed', error);
    return reply.code(mapped.status).send(mapped.body);
  });

  app.get('/api/hello', { config: { auth: 'public' } }, async () => helloResponseSchema.parse(helloFrom(ctx)));
  app.get('/api/health', { config: { auth: 'public' } }, async () => ({ ok: true }));
  registerLibraryRoutes(app, ctx);
  registerQueueRoutes(app, ctx);
  registerPlayerRoutes(app, ctx);
  registerOutputRoutes(app, ctx);
  registerMediaRoutes(app, ctx);
  await registerWebsocket(app, ctx);
  registerBridgeRoutes(app, ctx);
  registerRadioRoutes(app, ctx);

  app.addHook('onClose', async () => {
    ctx.radio.close();
    ctx.output.stop();
    ctx.library.close();
    await ctx.player.stop();
    ctx.db.close();
  });

  return app;
}

export async function start(): Promise<void> {
  const app = await buildServer();
  const { config } = app.ctx;
  await app.listen({ port: config.port, host: config.host });
  app.ctx.log.info(`Hrvatko Jukebox listening on http://${config.host}:${config.port}`);
}
