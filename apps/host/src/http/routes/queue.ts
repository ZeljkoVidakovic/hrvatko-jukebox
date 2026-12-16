import { addQueueBodySchema, adminAddQueueBodySchema, moveQueueBodySchema } from '@hrvatko-jukebox/shared';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';
import { headerKey, runIdempotent } from '../../services/idempotency.js';
import type { LedgerActor } from '../../services/ledger.js';
import { allows } from '../../services/permissions.js';
import { currentParty } from '../../services/party.js';

export function registerQueueRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/queue', { config: { auth: 'user' } }, async () => ({
    ...ctx.queue.list(),
    playback: ctx.player.view(),
  }));

  app.post('/api/queue', { config: { auth: 'user' } }, async (request, reply) => {
    const body = addQueueBodySchema.parse(request.body);
    const control =
      request.isAdmin ||
      (request.staffRole === 'waiter' && allows('waiter', 'queue.control', ctx.settings));
    if (!control && !ctx.settings.get('guests_can_queue')) {
      throw new HttpError(403, 'GUESTS_CANNOT_ADD', 'Guests cannot add songs right now');
    }
    if (!control && request.userId) {
      const track = ctx.library.getTrack(body.trackId);
      if (track) ctx.sources.assertCanAdd(track, request.userId);
    }
    const item = await ctx.queue.add(
      { isAdmin: control, userId: request.userId },
      body.trackId,
    );
    return reply.code(201).send({ itemId: item.id, queue: ctx.queue.list() });
  });

  app.post('/api/queue/:itemId/skip', { config: { auth: 'user' } }, async (request, reply) => {
    const params = z.object({ itemId: z.coerce.number().int().positive() }).parse(request.params);
    const userId = request.userId;
    if (!userId) throw new HttpError(401, 'UNAUTHORIZED', 'Join the party first');
    const hit = runIdempotent(ctx.db, headerKey(request.headers), userId, `skip:${params.itemId}`, () => {
      const result = skipQueueItem(ctx, userId, params.itemId, request.staffRole);
      return { status: 201, body: result };
    });
    return reply.code(hit.status).send(hit.body);
  });

  app.post('/api/admin/queue', { config: { auth: 'staff', capability: 'queue.control' } }, async (request, reply) => {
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

  app.delete('/api/admin/queue/:itemId', { config: { auth: 'staff', capability: 'queue.control' } }, async (request) => {
    const params = z.object({ itemId: z.coerce.number().int().positive() }).parse(request.params);
    ctx.queue.remove(params.itemId);
    return { queue: ctx.queue.list() };
  });

  app.post('/api/admin/queue/:itemId/move', { config: { auth: 'staff', capability: 'queue.control' } }, async (request) => {
    const params = z.object({ itemId: z.coerce.number().int().positive() }).parse(request.params);
    const body = moveQueueBodySchema.parse(request.body);
    ctx.queue.move(params.itemId, body.afterItemId);
    return { queue: ctx.queue.list() };
  });

  app.post('/api/admin/queue/clear', { config: { auth: 'staff', capability: 'queue.control' } }, async () => {
    const waiting = ctx.queue.list().items;
    for (const item of waiting) ctx.queue.remove(item.id);
    return { queue: ctx.queue.list() };
  });
}

function skipQueueItem(
  ctx: HostContext,
  userId: string,
  itemId: number,
  role: 'waiter' | 'admin' | 'owner' | null,
): { chargeId: number; amountMinor: number; queue: ReturnType<HostContext['queue']['list']> } {
  if (!role && !ctx.settings.get('guests_can_skip')) {
    throw new HttpError(403, 'FORBIDDEN', 'Guests cannot skip');
  }
  if (!ctx.settings.get('queue_skip_enabled') || ctx.settings.get('queue_skip_price_minor') <= 0) {
    throw new HttpError(403, 'SKIP_DISABLED', 'Paid skips are turned off');
  }
  const price = ctx.settings.get('queue_skip_price_minor');
  const party = currentParty(ctx.db);
  if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
  const actor: LedgerActor = { type: role ?? 'guest', id: userId };
  const run = ctx.db.transaction(() => {
    const moved = ctx.queue.bumpUp(itemId);
    const table = ctx.ordering.myTable(userId);
    const tabId =
      table?.tabId && table.status === 'approved' ? table.tabId : ctx.ledger.personTab(party.id, userId);
    const chargeId = ctx.ledger.charge({
      tabId,
      kind: 'manual',
      userId,
      refType: 'queue_skip',
      refId: String(itemId),
      description: `Queue skip: ${moved.title}`,
      amountMinor: price,
      actor,
    });
    return chargeId;
  });
  try {
    const chargeId = run();
    return { chargeId, amountMinor: price, queue: ctx.queue.list() };
  } catch (error) {
    ctx.queue.publish();
    throw error;
  }
}
