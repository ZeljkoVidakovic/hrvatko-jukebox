import fs from 'node:fs';
import {
  manualStationSchema,
  playStationSchema,
  radioSourceBodySchema,
  radioSourcePatchSchema,
} from '@hrvatko-jukebox/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';

export function registerRadioRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/radio/now', { config: { auth: 'user' } }, async (request) => {
    return ctx.radio.now(request.userId ?? 'guest');
  });

  app.get('/api/radio/icon/:stationId', { config: { auth: 'user' } }, async (request, reply) => {
    const params = z.object({ stationId: z.coerce.number().int().positive() }).parse(request.params);
    const file = await ctx.radio.icon(params.stationId);
    if (!file) throw new HttpError(404, 'NOT_FOUND', 'No icon');
    return reply.type(file.endsWith('.png') ? 'image/png' : 'image/jpeg').send(fs.createReadStream(file));
  });

  app.get('/api/live/radio.mp3', { config: { auth: 'public' } }, async (request, reply) => {
    const query = z.object({ st: z.string().optional() }).parse(request.query);
    if (!liveAuthorised(ctx, request, query.st)) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to listen');
    reply.header('content-type', 'audio/mpeg');
    reply.header('cache-control', 'no-store');
    return reply.send(ctx.radio.relay.listen());
  });

  app.get('/api/admin/radio/sources', { config: { auth: 'admin' } }, async () => ({ sources: ctx.radio.sources() }));

  app.post('/api/admin/radio/sources', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = radioSourceBodySchema.parse(request.body);
    reply.code(201);
    return ctx.radio.addSource(body.name, body.type, body.config);
  });

  app.patch('/api/admin/radio/sources/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = radioSourcePatchSchema.parse(request.body);
    return ctx.radio.patchSource(params.id, body);
  });

  app.delete('/api/admin/radio/sources/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    ctx.radio.deleteSource(params.id);
    return { ok: true };
  });

  app.post('/api/admin/radio/sources/:id/refetch', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    return ctx.radio.refetch(params.id);
  });

  app.post('/api/admin/radio/refetch-all', { config: { auth: 'admin' } }, async () => {
    await ctx.radio.refetchAll();
    return { ok: true };
  });

  app.get('/api/admin/radio/stations', { config: { auth: 'admin' } }, async (request) => {
    const query = z
      .object({
        q: z.string().optional(),
        country: z.string().optional(),
        tag: z.string().optional(),
        codec: z.string().optional(),
        minBitrate: z.coerce.number().optional(),
        sourceId: z.coerce.number().optional(),
        favorites: z.string().optional(),
        offset: z.coerce.number().optional(),
        limit: z.coerce.number().optional(),
      })
      .parse(request.query);
    return ctx.radio.search({ ...query, favorites: query.favorites === '1' });
  });

  app.get('/api/admin/radio/facets', { config: { auth: 'admin' } }, async () => ctx.radio.facets());

  app.post('/api/admin/radio/stations', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = manualStationSchema.parse(request.body);
    reply.code(201);
    return ctx.radio.addManual(body.name, body.streamUrl, body.iconUrl, body.tags);
  });

  app.put('/api/admin/radio/favorites/:stationId', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ stationId: z.coerce.number().int().positive() }).parse(request.params);
    ctx.radio.favorite(params.stationId, true);
    return { ok: true };
  });

  app.delete('/api/admin/radio/favorites/:stationId', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ stationId: z.coerce.number().int().positive() }).parse(request.params);
    ctx.radio.favorite(params.stationId, false);
    return { ok: true };
  });

  app.post('/api/admin/radio/play', { config: { auth: 'admin' } }, async (request) => {
    const body = playStationSchema.parse(request.body);
    await ctx.radio.play(body.stationId);
    return ctx.radio.now('admin');
  });

  app.post('/api/admin/radio/stop', { config: { auth: 'admin' } }, async () => {
    await ctx.radio.stop();
    return ctx.radio.now('admin');
  });
}

function liveAuthorised(ctx: HostContext, request: FastifyRequest, token: string | undefined): boolean {
  if (token && ctx.tokens.verify(token, 0)) return true;
  const header = request.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  return Boolean(ctx.auth.userFromToken(bearer) || ctx.auth.adminFromToken(bearer));
}
