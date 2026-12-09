import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { HostContext } from '../../context.js';
import { allows } from '../../services/permissions.js';
import { isLoopback } from '../../util/ip.js';
import { sendError } from '../errors.js';

export interface RouteRecord {
  method: string;
  url: string;
  auth: string;
}

export function isLocalhost(ip: string | undefined): boolean {
  return isLoopback(ip);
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
    request.staffId = null;
    request.staffRole = null;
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
    const staff = ctx.staff.fromToken(token) ?? ctx.staff.fromToken(explicitAdmin);
    const legacyAdmin = ctx.auth.adminFromToken(token) || ctx.auth.adminFromToken(explicitAdmin);
    const bearerIsPrivileged = Boolean(staff) || ctx.auth.adminFromToken(token);
    const user =
      ctx.auth.userFromToken(explicitUser) ?? ctx.auth.userFromToken(bearerIsPrivileged ? undefined : token);
    const role = staff?.role ?? (legacyAdmin ? 'owner' : null);
    request.staffId = staff?.id ?? (legacyAdmin ? ctx.staff.ownerId() : null);
    request.staffRole = role;
    request.isAdmin = role === 'admin' || role === 'owner';
    const capability = request.routeOptions.config.capability;

    if ((role === 'admin' || role === 'owner') && !ctx.settings.get('admin_lan_access') && !isLocalhost(request.ip)) {
      return sendError(reply, 403, 'FORBIDDEN', 'Admin sign-in is only allowed on this computer');
    }
    if (auth === 'owner') {
      if (role !== 'owner') {
        return sendError(reply, role || user ? 403 : 401, role || user ? 'FORBIDDEN' : 'UNAUTHORIZED', 'Owner only');
      }
      request.userId = user?.id ?? ctx.queue.hostUserId;
      return;
    }
    if (auth === 'admin') {
      if (!request.isAdmin) {
        if (user || staff) return sendError(reply, 403, 'FORBIDDEN', 'Admin only');
        return sendError(reply, 401, 'UNAUTHORIZED', 'Sign in as admin');
      }
      request.userId = user?.id ?? ctx.queue.hostUserId;
      return;
    }
    if (auth === 'staff') {
      if (!role) {
        if (user) return sendError(reply, 403, 'FORBIDDEN', 'Staff only');
        return sendError(reply, 401, 'UNAUTHORIZED', 'Sign in as staff');
      }
      if (capability && !allows(role, capability, ctx.settings)) {
        return sendError(reply, 403, 'FORBIDDEN', 'You cannot do that');
      }
      request.userId = user?.id ?? ctx.queue.hostUserId;
      return;
    }
    if (!user && !role) return sendError(reply, 401, 'UNAUTHORIZED', 'Join the party first');
    if (user && !role) {
      const gate = ctx.membership.canUse(user.id, request.method, request.routeOptions.url ?? request.url);
      if (!gate.ok) return sendError(reply, 403, gate.code, gate.code === 'BANNED' ? 'You cannot use this party' : 'Waiting for approval');
    } else if (user?.banned) {
      return sendError(reply, 403, 'BANNED', 'You cannot use this party');
    }
    request.userId = user?.id ?? ctx.queue.hostUserId;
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
    auth?: 'public' | 'user' | 'admin' | 'localhost' | 'staff' | 'owner';
    capability?: import('../../services/permissions.js').Capability;
  }
  interface FastifyRequest {
    userId: string | null;
    isAdmin: boolean;
    staffId: string | null;
    staffRole: 'waiter' | 'admin' | 'owner' | null;
  }
  interface FastifyInstance {
    routeTable: RouteRecord[];
  }
}
