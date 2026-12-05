import { helloResponseSchema, PRODUCT_NAME } from '@hrvatko-jukebox/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, type AppConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { ensurePathDirs, resolvePaths, type AppPaths } from '../paths.js';

export interface BuildOptions {
  dataDir?: string;
  uploadsDir?: string;
  config?: Partial<AppConfig>;
  quiet?: boolean;
}

function readVersion(): string {
  const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../package.json');
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function ensureHostId(dataDir: string): string {
  const file = path.join(dataDir, 'host.json');
  if (fs.existsSync(file)) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { hostId?: string };
    if (parsed.hostId) return parsed.hostId;
  }
  const hostId = crypto.randomUUID();
  fs.writeFileSync(file, JSON.stringify({ hostId }, null, 2));
  return hostId;
}

export async function buildServer(options: BuildOptions = {}): Promise<FastifyInstance> {
  const env = { ...process.env };
  if (options.dataDir) env.HJ_DATA_DIR = options.dataDir;
  if (options.uploadsDir) env.HJ_UPLOADS_DIR = options.uploadsDir;
  const paths: AppPaths = resolvePaths(env);
  ensurePathDirs(paths);
  const config = { ...loadConfig(env), ...options.config, version: readVersion() };
  const log = createLogger(options.quiet ? null : paths.logsDir, options.quiet === true);
  const hostId = ensureHostId(paths.dataDir);

  const app = Fastify({ logger: false });
  app.decorate('hj', { paths, config, log, hostId });

  app.get('/api/hello', { config: { auth: 'public' } }, async () => {
    const body = {
      hostId,
      name: PRODUCT_NAME,
      version: config.version,
      partyMode: 'personal' as const,
      joinLocked: false,
      setupRequired: true,
    };
    return helloResponseSchema.parse(body);
  });

  app.get('/api/health', { config: { auth: 'public' } }, async () => ({ ok: true }));

  return app;
}

export async function start(): Promise<void> {
  const app = await buildServer();
  const config = loadConfig();
  await app.listen({ port: config.port, host: config.host });
  console.log(`Hrvatko Jukebox listening on http://${config.host}:${config.port}`);
}
