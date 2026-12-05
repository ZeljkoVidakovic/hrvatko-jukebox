import type { FastifyInstance } from 'fastify';
import { sendError } from '../errors.js';

/** Phase 1–2 stand-in: admin routes accept localhost only. Phase 3 replaces this. */
export function isLocalhost(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalised = ip.replace(/^::ffff:/, '');
  return normalised === '127.0.0.1' || normalised === '::1' || normalised === 'localhost';
}

export function registerAuth(app: FastifyInstance): void {
  app.addHook('preValidation', async (request, reply) => {
    const auth = request.routeOptions.config.auth ?? 'public';
    if (auth === 'public') return;
    if (auth === 'admin' || auth === 'localhost') {
      if (!isLocalhost(request.ip)) {
        return sendError(reply, 403, 'FORBIDDEN', 'This route is only available from the host computer');
      }
    }
  });
}

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: 'public' | 'user' | 'admin' | 'localhost';
  }
}
