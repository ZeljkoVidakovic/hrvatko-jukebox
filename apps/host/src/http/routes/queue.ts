import { addQueueBodySchema, adminAddQueueBodySchema, moveQueueBodySchema } from '@hrvatko-jukebox/shared';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';

export function registerQueueRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/queue', { config: { auth: 'user' } }, async () => ({
    ...ctx.queue.list(),
    playback: ctx.player.view(),
  }));

  app.post('/api/queue', { config: { auth: 'user' } }, async (request, reply) => {
    const body = addQueueBodySchema.parse(request.body);
    const staff = Boolean(request.staffId) || request.isAdmin;
    if (!staff && request.userId) {
      const track = ctx.library.getTrack(body.trackId);
      if (track) ctx.sources.assertCanAdd(track, request.userId);
    }
    const item = await ctx.queue.add(
      { isAdmin: staff, userId: request.userId },
      body.trackId,
    );
    return reply.code(201).send({ itemId: item.id, queue: ctx.queue.list() });
  });

  app.post('/api/admin/queue', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = adminAddQueueBodySchema.parse(request.body);
    const ids: number[] = [];
    for (const trackId of body.trackIds) {
      const item = await ctx.queue.add({ isAdmin: true, userId: request.userId }, trackId);
      ids.push(item.id);
    }
    if (body.position === 'next') {
      for (const id of [...ids].reverse()) ctx.queue.move(id, null);
    }
    return reply.code(201).send({ itemIds: ids, queue: ctx.queue.list() });
  });

  app.delete('/api/admin/queue/:itemId', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ itemId: z.coerce.number().int().positive() }).parse(request.params);
    ctx.queue.remove(params.itemId);
    return { queue: ctx.queue.list() };
  });

  app.post('/api/admin/queue/:itemId/move', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ itemId: z.coerce.number().int().positive() }).parse(request.params);
    const body = moveQueueBodySchema.parse(request.body);
    ctx.queue.move(params.itemId, body.afterItemId);
    return { queue: ctx.queue.list() };
  });

  app.post('/api/admin/queue/clear', { config: { auth: 'admin' } }, async () => {
    const waiting = ctx.queue.list().items;
    for (const item of waiting) ctx.queue.remove(item.id);
    return { queue: ctx.queue.list() };
  });
}
