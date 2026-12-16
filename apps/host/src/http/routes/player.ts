import { muteBodySchema, nudgeBodySchema, seekBodySchema, volumeBodySchema } from '@hrvatko-jukebox/shared';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';

export function registerPlayerRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/admin/player', { config: { auth: 'admin' } }, async () => ({
    ...ctx.player.view(),
    pid: ctx.player.pid(),
    available: ctx.player.available,
    lastLoadfile: ctx.player.lastReplaceLoadfile ?? ctx.player.lastLoadfile,
    mpvVersion: ctx.player.mpvVersion,
  }));

  app.post('/api/admin/player/play', { config: { auth: 'admin' } }, async () => {
    await ctx.player.resume();
    return ctx.player.view();
  });

  app.post('/api/admin/player/pause', { config: { auth: 'admin' } }, async () => {
    await ctx.player.pause();
    return ctx.player.view();
  });

  app.post('/api/admin/player/next', { config: { auth: 'admin' } }, async () => {
    await ctx.player.next();
    return { playback: ctx.player.view(), queue: ctx.queue.list() };
  });

  app.post('/api/admin/player/previous', { config: { auth: 'admin' } }, async () => {
    await ctx.player.previous();
    return { playback: ctx.player.view(), queue: ctx.queue.list() };
  });

  app.post('/api/admin/player/seek', { config: { auth: 'admin' } }, async (request) => {
    const body = seekBodySchema.parse(request.body);
    await ctx.player.seek(body.positionMs);
    return ctx.player.view();
  });

  app.post('/api/admin/player/volume', { config: { auth: 'admin' } }, async (request) => {
    const body = volumeBodySchema.parse(request.body);
    await ctx.player.setVolume(body.volume);
    return ctx.player.view();
  });

  app.post('/api/admin/player/mute', { config: { auth: 'admin' } }, async (request) => {
    const body = muteBodySchema.parse(request.body);
    await ctx.player.setMuted(body.muted);
    return ctx.player.view();
  });

  app.post('/api/admin/player/nudge', { config: { auth: 'admin' } }, async (request) => {
    const body = nudgeBodySchema.parse(request.body);
    await ctx.player.seekBy(body.deltaMs);
    return ctx.player.view();
  });
}
