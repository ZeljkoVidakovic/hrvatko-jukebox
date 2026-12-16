import { joinBodySchema, nicknameBodySchema, setupBodySchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { publicSettings, type HostContext } from '../../context.js';
import { ensureOwner } from '../../services/staff.js';
import { sha256 } from '../../util/hash.js';
import { HttpError } from '../errors.js';

export function registerPublicRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/time', { config: { auth: 'public' } }, async () => ({ now: Date.now() }));
  app.get('/api/join-link', { config: { auth: 'public' } }, async () => ({
    shortUrl: ctx.net.shortJoinUrl(),
    joinUrl: ctx.net.joinUrl(ctx.auth.joinToken(), ctx.hostId),
  }));
  app.get('/j', { config: { auth: 'public' } }, async (_request, reply) => {
    return reply.redirect(ctx.net.joinUrl(ctx.auth.joinToken(), ctx.hostId));
  });

  app.post('/api/setup', { config: { auth: 'localhost' } }, async (request) => {
    const body = setupBodySchema.parse(request.body);
    if (body.startFresh) ctx.auth.wipeAccounts();
    const result = ctx.auth.setup(body.password, request.ip, request.headers['user-agent'], body.username, body.passwordAgain);
    const mode = body.partyMode ?? 'party';
    ctx.settings.set('party_mode', mode);
    if (mode === 'bar') ctx.settings.set('join_approval', 'on');
    if (mode === 'personal') ctx.settings.set('join_approval', 'off');
    if (body.venueName) ctx.settings.set('venue_name', body.venueName);
    ensureOwner(ctx.db, ctx.settings.raw('admin_password_hash'));
    ctx.staff.openOwnerSession(sha256(result.adminToken), request.ip, request.headers['user-agent']);
    if (body.musicPath) {
      const root = ctx.library.addRoot(body.musicPath);
      void ctx.library.scanMany([root.id]);
    }
    return result;
  });

  app.post('/api/setup/wipe', { config: { auth: 'localhost' } }, async () => {
    if (!ctx.auth.setupRequired() && !ctx.auth.hasExistingData()) {
      throw new HttpError(409, 'CONFLICT', 'Nothing to clear');
    }
    ctx.auth.wipeAccounts();
    return { ok: true };
  });

  app.post('/api/account/signup', { config: { auth: 'public' } }, async (request, reply) => {
    const body = z
      .object({
        joinToken: z.string().min(1).optional(),
        username: z.string().min(2).max(24),
        pin: z.string().regex(/^\d{6}$/),
      })
      .parse(request.body);
    const joined = ctx.auth.signup(body.joinToken, body.username, body.pin, request.ip, request.headers['user-agent']);
    const status = ctx.membership.enroll(joined.user.id, joined.user.nickname);
    return reply.code(201).send({ ...joined, status });
  });
  app.post('/api/account/login', { config: { auth: 'public' } }, async (request) => {
    const body = z.object({ username: z.string().min(1).max(24), pin: z.string().regex(/^\d{6}$/) }).parse(request.body);
    return ctx.auth.loginGuest(body.username, body.pin, request.ip);
  });
  app.post('/api/account/logout', { config: { auth: 'user' } }, async (request) => {
    const header = request.headers.authorization;
    ctx.auth.logoutUser(header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    return { ok: true };
  });
  app.post('/api/join', { config: { auth: 'public' } }, async (request, reply) => {
    const body = joinBodySchema.parse(request.body);
    const joined = ctx.auth.join(body.joinToken, body.nickname, request.ip, request.headers['user-agent']);
    const status = ctx.membership.enroll(joined.user.id, joined.user.nickname);
    return reply.code(201).send({
      ...joined,
      status,
      settingsPublic: publicSettings(ctx),
    });
  });

  app.get('/api/me', { config: { auth: 'user' } }, async (request) => {
    const user = ctx.auth.userFromToken(bearer(request));
    return {
      user: user ? { id: user.id, nickname: user.nickname } : { id: request.userId, nickname: 'Host' },
      isAdmin: request.isAdmin,
      quota: ctx.queue.quota(user?.id ?? request.userId ?? ctx.queue.hostUserId),
    };
  });

  app.post('/api/me/nickname', { config: { auth: 'user' } }, async (request) => {
    const body = nicknameBodySchema.parse(request.body);
    if (!request.userId) return { ok: false };
    const nickname = ctx.auth.changeNickname(request.userId, body.nickname);
    return { ok: true, nickname };
  });
}

function bearer(request: { headers: { authorization?: string } }): string | undefined {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim();
}
