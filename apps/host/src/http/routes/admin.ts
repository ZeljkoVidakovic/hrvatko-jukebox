import { loginBodySchema, passwordChangeSchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';

export function registerAdminRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.post('/api/admin/login', { config: { auth: 'public' } }, async (request, reply) => {
    const body = loginBodySchema.parse(request.body);
    try {
      const session = ctx.auth.login(body.password, request.ip, request.headers['user-agent']);
      return session;
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) {
        const details = error.details as { retryAfterSec?: number } | undefined;
        if (details?.retryAfterSec) reply.header('retry-after', String(details.retryAfterSec));
      }
      throw error;
    }
  });

  app.post('/api/admin/logout', { config: { auth: 'admin' } }, async (request) => {
    const header = request.headers.authorization;
    const adminHeader = request.headers['x-admin-token'];
    const token =
      (Array.isArray(adminHeader) ? adminHeader[0] : adminHeader) ||
      (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    ctx.auth.logout(token);
    return { ok: true };
  });

  app.post('/api/admin/password', { config: { auth: 'admin' } }, async (request) => {
    const body = passwordChangeSchema.parse(request.body);
    ctx.auth.changePassword(body.old, body.new);
    return { ok: true };
  });

  app.get('/api/admin/audit', { config: { auth: 'admin' } }, async () => ({
    entries: ctx.audit.recent(),
  }));

  app.get('/api/admin/party', { config: { auth: 'admin' } }, async () => ({
    joinToken: ctx.auth.joinToken(),
    partyMode: ctx.settings.get('party_mode'),
    joinLocked: ctx.settings.get('join_locked'),
  }));
}
