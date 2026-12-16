import { libraryDeleteSchema, libraryMergeSchema, libraryMoveSchema, searchQuerySchema, rootBodySchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';
import { isLocalhost } from '../hooks/auth.js';
import { presentTrack } from '../../services/library.js';

const rescanSchema = z.object({ rootId: z.number().int().positive().optional() });
const folderQuery = z.object({
  rootId: z.coerce.number().int().positive(),
  dir: z.string().optional().default(''),
});
const browseQuery = z.object({ path: z.string().optional() });

function guestScope(ctx: HostContext, request: { isAdmin: boolean; staffId: string | null; userId: string | null }) {
  const parts: { sql: string; params: (string | number)[] }[] = [];
  if (!request.isAdmin && !request.staffId) {
    const guest = ctx.sources.scopeForGuest(request.userId ?? '');
    if (guest) parts.push(guest);
  }
  if (ctx.settings.get('explicit_filter')) {
    parts.push({
      sql: "coalesce(t.genre,'') NOT LIKE '%explicit%' AND coalesce(t.title,'') NOT LIKE '%explicit%'",
      params: [],
    });
  }
  if (parts.length === 0) return null;
  return { sql: parts.map((part) => `(${part.sql})`).join(' AND '), params: parts.flatMap((part) => part.params) };
}

export function registerLibraryRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/library/duplicates', { config: { auth: 'user' } }, async (request) => {
    const query = z
      .object({
        title: z.string().optional(),
        artist: z.string().optional(),
        sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
      })
      .parse(request.query);
    return ctx.library.duplicates(query);
  });

  app.get('/api/library/search', { config: { auth: 'user' } }, async (request) => {
    const query = searchQuerySchema.parse(request.query);
    const result = ctx.library.search(query.q, query.limit, query.offset, guestScope(ctx, request));
    return { total: result.total, tracks: result.tracks.map(presentTrack) };
  });

  app.get('/api/library/tracks', { config: { auth: 'user' } }, async (request) => {
    const query = z
      .object({
        sort: z.enum(['title', 'artist', 'added']).optional().default('title'),
        limit: z.coerce.number().int().min(1).max(200).optional().default(50),
        offset: z.coerce.number().int().min(0).optional().default(0),
      })
      .parse(request.query);
    const result = ctx.library.listTracks(query.sort, query.limit, query.offset, guestScope(ctx, request));
    return { total: result.total, tracks: result.tracks.map(presentTrack) };
  });

  app.get('/api/library/artists', { config: { auth: 'user' } }, async (request) => ({
    artists: ctx.library.artists(guestScope(ctx, request)),
  }));

  app.get('/api/library/albums', { config: { auth: 'user' } }, async (request) => ({
    albums: ctx.library.albums(guestScope(ctx, request)),
  }));

  app.get('/api/library/albums/:id/tracks', { config: { auth: 'user' } }, async (request) => {
    const { id } = request.params as { id: string };
    return { tracks: ctx.library.albumTracks(id).map(presentTrack) };
  });

  app.get('/api/library/random', { config: { auth: 'user' } }, async (request) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(50).optional().default(10) }).parse(request.query);
    return { tracks: ctx.library.random(query.limit, guestScope(ctx, request)).map(presentTrack) };
  });

  app.get('/api/library/roots', { config: { auth: 'user' } }, async () => ({
    roots: ctx.library.listRoots(),
  }));

  app.get('/api/library/folders', { config: { auth: 'user' } }, async (request) => {
    const query = folderQuery.parse(request.query);
    const page = ctx.library.folders(query.rootId, query.dir, guestScope(ctx, request));
    return { subfolders: page.subfolders, tracks: page.tracks.map(presentTrack) };
  });

  app.get('/api/art/:artHash', { config: { auth: 'public' } }, async (request, reply) => {
    const { artHash: hash } = request.params as { artHash: string };
    const art = ctx.library.readArt(hash);
    if (!art) throw new HttpError(404, 'NOT_FOUND', 'Artwork not found');
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('content-type', art.mime)
      .header('x-content-type-options', 'nosniff')
      .send(art.bytes);
  });

  app.get('/api/admin/library/roots', { config: { auth: 'admin' } }, async () => ({
    roots: ctx.library.listRoots(),
  }));

  app.post('/api/admin/library/roots', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = rootBodySchema.parse(request.body);
    const root = ctx.library.addRoot(body.path, body.label);
    void ctx.library.scanMany([root.id]).catch((error: unknown) => ctx.log.error('scan failed', error));
    return reply.code(201).send({ root });
  });

  app.delete('/api/admin/library/roots/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    ctx.library.removeRoot(params.id);
    return { ok: true };
  });

  app.post('/api/admin/library/rescan', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = rescanSchema.parse(request.body ?? {});
    const ids = body.rootId ? [body.rootId] : ctx.library.listRoots().filter((root) => root.enabled).map((root) => root.id);
    if (ids.length === 0) throw new HttpError(400, 'VALIDATION', 'No library roots to scan');
    void ctx.library.scanMany(ids);
    return reply.code(202).send({ started: true, rootIds: ids });
  });

  app.get('/api/admin/library/scan', { config: { auth: 'admin' } }, async () => ctx.library.progress);

  app.post('/api/admin/library/import', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = z
      .object({
        url: z.string().min(1).max(2000),
        folderName: z.string().trim().min(1).max(80).optional(),
      })
      .parse(request.body);
    const job = ctx.importer.start(body.url, body.folderName);
    return reply.code(202).send(job);
  });

  app.get('/api/admin/library/import/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    return ctx.importer.get(params.id);
  });

  app.post('/api/admin/library/import/:id/cancel', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().uuid() }).parse(request.params);
    return ctx.importer.cancel(params.id);
  });

  app.post('/api/admin/library/tracks/move', { config: { auth: 'admin' } }, async (request) => {
    const body = libraryMoveSchema.parse(request.body);
    return ctx.library.moveTracks(body.trackIds, body.destRootId, body.destDir);
  });

  app.post('/api/admin/library/folders/merge', { config: { auth: 'admin' } }, async (request) => {
    const body = libraryMergeSchema.parse(request.body);
    return ctx.library.mergeFolders(body.rootId, body.fromDir, body.toDir);
  });

  app.post('/api/admin/library/tracks/delete', { config: { auth: 'admin' } }, async (request) => {
    const body = libraryDeleteSchema.parse(request.body);
    for (const id of body.trackIds) ctx.queue.removeIfQueued(id);
    return ctx.library.deleteTracks(body.trackIds);
  });

  app.get('/api/admin/fs/browse', { config: { auth: 'public' } }, async (request) => {
    assertFolderBrowse(ctx, request);
    const query = browseQuery.parse(request.query);
    return ctx.library.browseFs(query.path);
  });

  app.get('/api/admin/fs/list', { config: { auth: 'public' } }, async (request) => {
    assertFolderBrowse(ctx, request);
    const query = browseQuery.parse(request.query);
    return ctx.library.browseFs(query.path);
  });
}

function assertFolderBrowse(ctx: HostContext, request: FastifyRequest): void {
  const setup = !ctx.settings.raw('admin_password_hash');
  if (setup && isLocalhost(request.ip)) return;
  const header = request.headers.authorization;
  const adminHeader = request.headers['x-admin-token'];
  const token =
    (Array.isArray(adminHeader) ? adminHeader[0] : adminHeader) ||
    (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  const staff = ctx.staff.fromToken(token);
  const admin = ctx.auth.adminFromToken(token);
  const role = staff?.role ?? (admin ? 'owner' : null);
  if (role !== 'admin' && role !== 'owner') {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sign in as admin');
  }
  if (!ctx.settings.get('admin_lan_access') && !isLocalhost(request.ip)) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin sign-in is only allowed on this computer');
  }
}
