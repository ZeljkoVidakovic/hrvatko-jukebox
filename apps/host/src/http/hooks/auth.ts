import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { HostContext } from '../../context.js';
import { sendError } from '../errors.js';

export interface RouteRecord {
  method: string;
  url: string;
  auth: string;
}

export function isLocalhost(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalised = ip.replace(/^::ffff:/, '');
  return normalised === '127.0.0.1' || normalised === '::1' || normalised === 'localhost';
}

function bearer(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim();
}

export function registerAuth(app: FastifyInstance, ctx: HostContext): void {
  app.addHook('preValidation', async (request, reply) => {
    request.userId = null;
    request.isAdmin = false;
    const auth = request.routeOptions.config.auth ?? 'public';
    if (auth === 'public') return;
    if (auth === 'localhost') {
      if (!isLocalhost(request.ip)) {
        return sendError(reply, 403, 'FORBIDDEN', 'Open this page on the computer running Hrvatko Jukebox');
      }
      return;
    }
    const token = bearer(request);
    const explicitAdmin = headerString(request.headers['x-admin-token']);
    const explicitUser = headerString(request.headers['x-user-token']);
    const bearerIsAdmin = ctx.auth.adminFromToken(token);
    const isAdmin = bearerIsAdmin || ctx.auth.adminFromToken(explicitAdmin);
    const user =
      ctx.auth.userFromToken(explicitUser) ?? ctx.auth.userFromToken(bearerIsAdmin ? undefined : token);
    if (auth === 'admin') {
      if (!isAdmin) {
        if (user) return sendError(reply, 403, 'FORBIDDEN', 'Admin only');
        return sendError(reply, 401, 'UNAUTHORIZED', 'Sign in as admin');
      }
      request.userId = user?.id ?? ctx.queue.hostUserId;
      request.isAdmin = true;
      return;
    }
    if (!user && !isAdmin) return sendError(reply, 401, 'UNAUTHORIZED', 'Join the party first');
    if (user?.banned) return sendError(reply, 403, 'BANNED', 'You cannot use this party');
    request.userId = user?.id ?? ctx.queue.hostUserId;
    request.isAdmin = isAdmin;
  });
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export function requireActor(request: FastifyRequest, reply: FastifyReply): { userId: string; isAdmin: boolean } | null {
  if (!request.userId) {
    void sendError(reply, 401, 'UNAUTHORIZED', 'Join the party first');
    return null;
  }
  return { userId: request.userId, isAdmin: request.isAdmin };
}

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: 'public' | 'user' | 'admin' | 'localhost';
  }
  interface FastifyRequest {
    userId: string | null;
    isAdmin: boolean;
  }
  interface FastifyInstance {
    routeTable: RouteRecord[];
  }
}
