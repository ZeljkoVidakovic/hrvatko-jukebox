import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ffmpegBinary } from '../../config.js';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  wma: 'audio/x-ms-wma',
  aiff: 'audio/aiff',
  alac: 'audio/mp4',
};

export function registerMediaRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/stream-token/:trackId', { config: { auth: 'user' } }, async (request) => {
    const params = z.object({ trackId: z.string() }).parse(request.params);
    const userId = request.userId ?? ctx.queue.hostUserId;
    const trackId = params.trackId === 'current' ? ctx.player.view().trackId : Number(params.trackId);
    if (!trackId || !Number.isInteger(trackId) || trackId < 1) throw new HttpError(404, 'NOT_FOUND', 'Nothing playing');
    const track = ctx.library.getTrack(trackId);
    if (!track) throw new HttpError(404, 'NOT_FOUND', 'Track not found');
    if (!request.isAdmin && request.staffRole !== 'admin' && request.staffRole !== 'owner') {
      if (!ctx.sources.guestMayStream(userId, track, ctx.queue.partyId)) {
        throw new HttpError(403, 'SOURCE_NOT_ALLOWED', 'That song is not in a folder guests can use');
      }
    }
    return ctx.tokens.sign(trackId, userId);
  });

  app.get('/api/stream/:trackId', { config: { auth: 'public' } }, async (request, reply) => {
    const params = z.object({ trackId: z.string() }).parse(request.params);
    const trackId = params.trackId === 'current' ? ctx.player.view().trackId : Number(params.trackId);
    if (!trackId || !Number.isInteger(trackId) || trackId < 1) throw new HttpError(404, 'NOT_FOUND', 'Nothing playing');
    const query = z.object({ st: z.string().optional(), transcode: z.string().optional() }).parse(request.query);
    const who = authorised(ctx, request, trackId, query.st);
    if (!who) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to listen');
    const track = ctx.library.getTrack(trackId);
    const root = track ? ctx.library.listRoots().find((item) => item.id === track.root_id) : undefined;
    if (!track || !root) throw new HttpError(404, 'NOT_FOUND', 'Track not found');
    if (who.userId && !who.staff) {
      const gate = ctx.membership.canUse(who.userId, 'GET', '/api/queue');
      if (!gate.ok) throw new HttpError(403, gate.code, 'You cannot use this party');
      if (!ctx.sources.guestMayStream(who.userId, track, ctx.queue.partyId)) {
        throw new HttpError(403, 'SOURCE_NOT_ALLOWED', 'That song is not in a folder guests can use');
      }
    }
    const file = path.join(root.path, ...track.rel_path.split('/'));
    if (!fs.existsSync(file)) throw new HttpError(404, 'NOT_FOUND', 'File is missing');
    if (query.transcode === '1') {
      const ffmpeg = ffmpegBinary();
      try {
        execFileSync(ffmpeg, ['-version'], { stdio: 'ignore' });
      } catch {
        throw new HttpError(501, 'NOT_AVAILABLE', 'ffmpeg is not installed. Set FFMPEG_PATH or install ffmpeg.');
      }
      const child = spawn(ffmpeg, ['-v', 'error', '-i', file, '-f', 'mp3', '-b:a', '320k', 'pipe:1'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      reply.raw.on('close', () => child.kill());
      reply.header('content-type', 'audio/mpeg');
      reply.header('x-content-type-options', 'nosniff');
      return reply.send(child.stdout);
    }
    const total = fs.statSync(file).size;
    const ext = path.extname(file).slice(1).toLowerCase();
    reply.header('accept-ranges', 'bytes');
    reply.header('content-type', MIME[ext] ?? 'application/octet-stream');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'private, max-age=3600');
    const range = request.headers.range;
    if (!range) {
      reply.header('content-length', total);
      return reply.send(fs.createReadStream(file));
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) return unsatisfiable(reply, total);
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= total) {
      return unsatisfiable(reply, total);
    }
    const capped = Math.min(end, total - 1);
    reply.code(206);
    reply.header('content-range', `bytes ${start}-${capped}/${total}`);
    reply.header('content-length', capped - start + 1);
    return reply.send(fs.createReadStream(file, { start, end: capped }));
  });

  app.post('/api/uploads', { config: { auth: 'user' } }, async (request) => {
    const file = await request.file();
    if (!file) throw new HttpError(400, 'VALIDATION', 'Choose a file');
    const userId = request.userId ?? ctx.queue.hostUserId;
    const nickname =
      (ctx.db.prepare('SELECT nickname FROM users WHERE id = ?').get(userId) as { nickname: string } | undefined)
        ?.nickname ?? 'Guest';
    const saved = await ctx.uploads.save({
      userId,
      nickname,
      filename: file.filename,
      stream: file.file,
      isAdmin: request.isAdmin,
    });
    return saved;
  });

  app.get('/api/me/uploads', { config: { auth: 'user' } }, async (request) => {
    const userId = request.userId ?? ctx.queue.hostUserId;
    return {
      folder: ctx.library.uploadFolder(userId),
      files: ctx.library.uploadCount(userId),
      bytes: ctx.library.uploadBytes(userId),
    };
  });

  app.get('/api/admin/upload-folders', { config: { auth: 'admin' } }, async () => ({
    folders: ctx.uploads.folders(),
  }));

  app.patch('/api/admin/upload-folders/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    const body = z.object({ folderName: z.string().trim().min(1).max(40) }).parse(request.body);
    ctx.uploads.renameFolder(params.id, body.folderName);
    ctx.audit.write('admin', 'upload.rename', { id: params.id });
    return { ok: true };
  });

  app.delete('/api/admin/upload-folders/:id', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
    ctx.uploads.deleteFolder(params.id);
    ctx.audit.write('admin', 'upload.delete-folder', { id: params.id });
    return { ok: true };
  });

  app.delete('/api/admin/uploads/:trackId', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ trackId: z.coerce.number().int().positive() }).parse(request.params);
    ctx.uploads.deleteTrack(params.trackId);
    return { ok: true };
  });
}

function authorised(
  ctx: HostContext,
  request: FastifyRequest,
  trackId: number,
  token: string | undefined,
): { userId: string | null; staff: boolean } | null {
  if (token) {
    const signed = ctx.tokens.verify(token, trackId);
    if (signed) return { userId: signed.userId, staff: false };
  }
  const header = request.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const staff = ctx.staff.fromToken(bearer);
  if (staff || ctx.auth.adminFromToken(bearer)) {
    const user = ctx.auth.userFromToken(bearer);
    return { userId: user?.id ?? null, staff: true };
  }
  const user = ctx.auth.userFromToken(bearer);
  if (!user) return null;
  return { userId: user.id, staff: false };
}

function unsatisfiable(reply: FastifyReply, total: number) {
  reply.header('content-range', `bytes */${total}`);
  return reply.code(416).send();
}
