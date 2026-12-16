import { createReadStream } from 'node:fs';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import {
  adhocTableSchema,
  announcementSchema,
  banSchema,
  closeEventSchema,
  eventCreateSchema,
  eventPatchSchema,
  manualChargeSchema,
  messageSchema,
  openTableSchema,
  orderSchema,
  paymentSchema,
  reasonSchema,
  sourcesPutSchema,
  staffCreateSchema,
  staffLoginSchema,
  staffPatchSchema,
  tokenAdjustSchema,
  tokenApproveSchema,
  tokenConfigSchema,
  tokenPurchaseSchema,
  venuePutSchema,
  type I18nMap,
} from '@hrvatko-jukebox/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { HostContext } from '../../context.js';
import { HttpError } from '../errors.js';
import { seedDemo, onboarding } from '../../services/demo.js';
import { headerKey, runIdempotent } from '../../services/idempotency.js';
import { storeImage } from '../../services/images.js';
import type { LedgerActor } from '../../services/ledger.js';
import type { Actor } from '../../services/permissions.js';
import { renderReportPdf, renderTableQrPdf } from '../../services/pdf.js';
import { buildReport, reportCsv } from '../../services/reports.js';
import { eraseUser, runRetention } from '../../services/retention.js';
import { currentParty } from '../../services/party.js';

function actorOf(request: FastifyRequest): Actor {
  return {
    userId: request.userId,
    staffId: request.staffId,
    role: request.staffRole ?? 'guest',
  };
}

function ledgerActor(request: FastifyRequest): LedgerActor {
  if (request.staffRole) return { type: request.staffRole, id: request.staffId };
  return { type: 'guest', id: request.userId };
}

function safeName(name: string): string {
  if (!/^[a-f0-9]+(_thumb)?\.webp$/.test(name)) throw new HttpError(404, 'NOT_FOUND', 'Image not found');
  return name;
}

async function readUpload(request: FastifyRequest, maxBytes: number): Promise<Buffer> {
  const file = await request.file();
  if (!file) throw new HttpError(400, 'VALIDATION', 'Choose an image');
  const bytes = await file.toBuffer();
  if (bytes.length > maxBytes) throw new HttpError(400, 'VALIDATION', 'Image is too large');
  return bytes;
}

function send(reply: FastifyReply, status: number, body: unknown) {
  return reply.code(status).send(body);
}

export function registerV2Routes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/staff/picker', { config: { auth: 'public' } }, async () => ({
    staff: ctx.staff.roster().map((row) => ({ id: row.id, displayName: row.displayName })),
  }));
  app.post('/api/staff/login', { config: { auth: 'public' } }, async (request) => {
    const body = staffLoginSchema.parse(request.body);
    return ctx.staff.login(body.staffId, body.secret, request.ip, request.headers['user-agent'], body.deviceLabel);
  });
  app.post('/api/staff/logout', { config: { auth: 'staff' } }, async (request) => {
    const header = request.headers.authorization;
    ctx.staff.logout(header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    return { ok: true };
  });
  app.get('/api/staff', { config: { auth: 'staff' } }, async () => ({
    staff: ctx.staff.list().map((row) => ({
      id: row.id,
      displayName: row.display_name,
      role: row.role,
      active: row.active === 1,
      lastLoginAt: row.last_login_at,
    })),
  }));
  app.post('/api/staff', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = staffCreateSchema.parse(request.body);
    const row = ctx.staff.create(
      { staffId: request.staffId, role: request.staffRole ?? 'owner' },
      { displayName: body.displayName, role: body.role, secret: body.secret },
    );
    return reply.code(201).send({ id: row.id, displayName: row.display_name, role: row.role });
  });
  app.patch('/api/staff/:id', { config: { auth: 'admin' } }, async (request) => {
    const { id } = request.params as { id: string };
    const body = staffPatchSchema.parse(request.body);
    ctx.staff.patch({ staffId: request.staffId, role: request.staffRole ?? 'owner' }, id, body);
    return { ok: true };
  });
  app.post('/api/staff/:id/secret', { config: { auth: 'admin' } }, async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ secret: z.string().min(4).max(200) }).parse(request.body);
    ctx.staff.resetSecret({ staffId: request.staffId, role: request.staffRole ?? 'owner' }, id, body.secret);
    return { ok: true };
  });
  app.get('/api/staff/sessions', { config: { auth: 'owner' } }, async () => ({ sessions: ctx.staff.sessions() }));
  app.delete('/api/staff/sessions/:id', { config: { auth: 'owner' } }, async (request) => {
    ctx.staff.revokeSession((request.params as { id: string }).id);
    return { ok: true };
  });
  app.post('/api/staff/transfer', { config: { auth: 'owner' } }, async (request) => {
    const body = z.object({ staffId: z.string().min(1) }).parse(request.body);
    ctx.staff.transferOwnership({ staffId: request.staffId, role: 'owner' }, body.staffId);
    return { ok: true };
  });

  app.get('/api/join-status', { config: { auth: 'user' } }, async (request) => ctx.membership.joinStatus(request.userId!));
  app.post('/api/join/cancel', { config: { auth: 'user' } }, async (request) => {
    ctx.membership.cancel(request.userId!);
    return { ok: true };
  });
  app.post('/api/join/retry', { config: { auth: 'user' } }, async (request) => {
    ctx.membership.retry(request.userId!);
    return ctx.membership.joinStatus(request.userId!);
  });
  app.get('/api/members', { config: { auth: 'staff' } }, async (request) => {
    const query = z.object({ status: z.string().optional(), q: z.string().optional() }).parse(request.query);
    return {
      members: ctx.membership.list(query.status, query.q).map((row) => ({
        ...row,
        flagged: ctx.names.flagged(row.nickname),
      })),
    };
  });
  app.post('/api/members/approve-all', { config: { auth: 'staff', capability: 'members.decide' } }, async (request) => ({
    approved: ctx.membership.approveAll(actorOf(request)),
  }));
  app.post('/api/members/:id/approve', { config: { auth: 'staff', capability: 'members.decide' } }, async (request) => {
    const id = (request.params as { id: string }).id;
    const body = z.object({ nickname: z.string().trim().min(1).max(24).optional() }).parse(request.body ?? {});
    if (body.nickname) {
      const nickname = ctx.auth.changeNickname(id, body.nickname);
      ctx.queue.renameUser(id, nickname);
    }
    ctx.membership.decide(actorOf(request), id, 'approve');
    return { ok: true };
  });
  app.post('/api/members/:id/deny', { config: { auth: 'staff', capability: 'members.decide' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    ctx.membership.decide(actorOf(request), (request.params as { id: string }).id, 'deny', body.reason);
    return { ok: true };
  });
  app.post('/api/members/:id/kick', { config: { auth: 'staff', capability: 'members.decide' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    ctx.membership.decide(actorOf(request), (request.params as { id: string }).id, 'kick', body.reason);
    return { ok: true };
  });
  app.post('/api/members/:id/ban', { config: { auth: 'staff', capability: 'members.ban' } }, async (request) => {
    const body = banSchema.parse(request.body);
    ctx.membership.ban(actorOf(request), (request.params as { id: string }).id, body.reason, body.until, body.venueWide);
    return { ok: true };
  });
  app.post('/api/members/:id/unban', { config: { auth: 'staff', capability: 'members.ban' } }, async (request) => {
    ctx.membership.unban(actorOf(request), (request.params as { id: string }).id);
    return { ok: true };
  });
  app.post('/api/members/:id/message-block', { config: { auth: 'staff', capability: 'members.ban' } }, async (request) => {
    const body = z.object({ blocked: z.boolean() }).parse(request.body);
    ctx.membership.setMessageBlock((request.params as { id: string }).id, body.blocked);
    return { ok: true };
  });

  app.get('/api/sources', { config: { auth: 'staff' } }, async () => ({
    mode: ctx.settings.get('source_mode'),
    allowGuestUploads: ctx.settings.get('allow_guest_uploads'),
    allowlist: ctx.sources.list(),
    visible: ctx.sources.visibleCount(),
  }));
  app.put('/api/sources', { config: { auth: 'staff', capability: 'sources.manage' } }, async (request) => {
    const body = sourcesPutSchema.parse(request.body);
    ctx.sources.replace(
      body.mode,
      body.allowGuestUploads,
      body.allowlist.map((entry) => ({ rootId: entry.rootId, relDir: entry.relDir })),
    );
    return { ok: true };
  });
  app.get('/api/sources/tree', { config: { auth: 'staff' } }, async () => ({ roots: ctx.sources.tree() }));

  app.get('/api/venue', { config: { auth: 'public' } }, async () => ctx.events.publicVenue());
  app.put('/api/venue', { config: { auth: 'owner' } }, async (request) => {
    const body = venuePutSchema.parse(request.body);
    ctx.events.updateVenue(body, ledgerActor(request));
    return ctx.events.publicVenue();
  });
  app.post('/api/venue/logo', { config: { auth: 'admin' } }, async (request) => {
    const bytes = await readUpload(request, 1024 * 1024);
    const file = await storeImage(ctx.paths.venueDir, bytes, 512, 512);
    ctx.settings.set('venue_logo_file', file);
    return { file };
  });
  app.get('/api/venue/logo/:name', { config: { auth: 'public' } }, async (request, reply) => {
    const name = safeName((request.params as { name: string }).name);
    return reply.type('image/webp').header('x-content-type-options', 'nosniff').send(createReadStream(path.join(ctx.paths.venueDir, name)));
  });

  app.get('/api/event', { config: { auth: 'public' } }, async () => ctx.events.publicEvent());
  app.get('/api/events', { config: { auth: 'staff' } }, async (request) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }).parse(request.query);
    return { events: ctx.events.history(query.limit ?? 20) };
  });
  app.post('/api/events', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = eventCreateSchema.parse(request.body);
    const party = ctx.events.start(body, ledgerActor(request));
    return reply.code(201).send({ id: party.id, joinToken: party.join_token, name: party.name, mode: party.mode });
  });
  app.patch('/api/events/:id', { config: { auth: 'admin' } }, async (request) => {
    const body = eventPatchSchema.parse(request.body);
    ctx.events.patch((request.params as { id: string }).id, body, ledgerActor(request));
    return { ok: true };
  });
  app.post('/api/events/:id/closing', { config: { auth: 'admin' } }, async (request) => {
    ctx.events.beginClosing((request.params as { id: string }).id, ledgerActor(request));
    return { ok: true };
  });
  app.post('/api/events/:id/close', { config: { auth: 'admin' } }, async (request) => {
    const body = closeEventSchema.parse(request.body ?? {});
    const id = (request.params as { id: string }).id;
    const result = ctx.events.close(id, ledgerActor(request), Boolean(body.force), body.reason);
    try {
      ctx.backup.create('event');
    } catch {
      /* a backup failure must not undo a closed event */
    }
    return result;
  });
  app.post('/api/events/:id/reopen', { config: { auth: 'owner' } }, async (request) => {
    ctx.events.reopen((request.params as { id: string }).id, ledgerActor(request));
    return { ok: true };
  });
  app.get('/api/events/:id/blockers', { config: { auth: 'staff' } }, async (request) => ({
    blockers: ctx.events.blockers((request.params as { id: string }).id),
  }));

  app.get('/api/tokens/config', { config: { auth: 'user' } }, async () => ctx.songTokens.guestConfig());
  app.put('/api/tokens/config', { config: { auth: 'owner' } }, async (request) => {
    ctx.songTokens.saveConfig(tokenConfigSchema.parse(request.body));
    return { ok: true };
  });
  app.post('/api/tokens/purchase', { config: { auth: 'user' } }, async (request, reply) => {
    const body = tokenPurchaseSchema.parse(request.body ?? {});
    return reply.code(201).send(ctx.songTokens.request(request.userId!, body));
  });
  app.post('/api/tokens/purchase/:id/cancel', { config: { auth: 'user' } }, async (request) => {
    ctx.songTokens.cancel(request.userId!, Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.get('/api/tokens/purchases', { config: { auth: 'staff' } }, async (request) => {
    const query = z.object({ status: z.string().optional() }).parse(request.query);
    return { purchases: ctx.songTokens.listPurchases(query.status) };
  });
  app.post('/api/tokens/purchases/:id/approve', { config: { auth: 'staff', capability: 'tokens.approve' } }, async (request) => {
    const body = tokenApproveSchema.parse(request.body);
    ctx.songTokens.approve(Number((request.params as { id: string }).id), body.settlement, ledgerActor(request));
    return { ok: true };
  });
  app.post('/api/tokens/purchases/:id/reject', { config: { auth: 'staff', capability: 'tokens.approve' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    ctx.songTokens.reject(Number((request.params as { id: string }).id), ledgerActor(request), body.reason || 'rejected');
    return { ok: true };
  });
  app.post('/api/tokens/adjust', { config: { auth: 'staff', capability: 'tokens.grant' } }, async (request) => {
    const body = tokenAdjustSchema.parse(request.body);
    const userId = z.object({ userId: z.string().min(1) }).parse(request.body).userId;
    ctx.songTokens.adjust(userId, body.delta, body.reason, body.note, ledgerActor(request));
    return { ok: true };
  });

  app.get('/api/me/tab', { config: { auth: 'user' } }, async (request) => {
    const party = currentParty(ctx.db);
    if (!party) return { tabId: null, balance: 0, tokens: 0 };
    const tabId = ctx.ledger.personTab(party.id, request.userId!);
    return { tabId, balance: ctx.ledger.balance(tabId), tokens: ctx.ledger.tokenBalance(party.id, request.userId!) };
  });
  app.get('/api/tabs', { config: { auth: 'staff' } }, async () => {
    const party = currentParty(ctx.db);
    if (!party) return { tabs: [] };
    const rows = ctx.db.prepare('SELECT * FROM tabs WHERE party_id = ? ORDER BY id DESC').all(party.id) as { id: number }[];
    return { tabs: rows.map((row) => ({ ...row, balance: ctx.ledger.balance(row.id) })) };
  });
  app.post('/api/tabs/:id/charges', { config: { auth: 'staff' } }, async (request, reply) => {
    const body = manualChargeSchema.parse(request.body);
    const tabId = Number((request.params as { id: string }).id);
    assertStaffCharge(ctx, request, tabId, body.kind, body.amountMinor);
    const hit = runIdempotent(ctx.db, headerKey(request.headers), request.staffId ?? 'staff', `charge:${tabId}`, () => {
      const id = ctx.ledger.charge({
        tabId,
        userId: null,
        kind: body.kind,
        description: body.description,
        amountMinor: body.amountMinor,
        actor: ledgerActor(request),
      });
      return { status: 201, body: { id } };
    });
    return send(reply, hit.status, hit.body);
  });
  app.post('/api/tabs/:id/payments', { config: { auth: 'staff' } }, async (request, reply) => {
    const body = paymentSchema.parse(request.body);
    const tabId = Number((request.params as { id: string }).id);
    const hit = runIdempotent(ctx.db, headerKey(request.headers), request.staffId ?? 'staff', `pay:${tabId}`, () => {
      const id = ctx.ledger.payment({
        tabId,
        amountMinor: body.amountMinor,
        method: body.method,
        forUserId: body.forUserId ?? null,
        externalReceiptNo: body.externalReceiptNo ?? null,
        note: body.note ?? null,
        actor: ledgerActor(request),
      });
      return { status: 201, body: { id, fiscalNotice: 'Not a fiscal receipt — Ovo nije fiskalni račun' } };
    });
    return send(reply, hit.status, hit.body);
  });
  app.post('/api/tabs/:id/request-bill', { config: { auth: 'user' } }, async (request) => {
    ctx.ordering.requestBill(actorOf(request), Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.post('/api/tabs/:id/cancel-bill', { config: { auth: 'user' } }, async (request) => {
    ctx.ordering.cancelBill(actorOf(request), Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.post('/api/tabs/:id/close', { config: { auth: 'staff' } }, async (request) => {
    ctx.ordering.closeTab(actorOf(request), Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.post('/api/charges/:id/void', { config: { auth: 'staff' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    voidStaffCharge(ctx, request, Number((request.params as { id: string }).id), body.reason || 'void');
    return { ok: true };
  });
  app.post('/api/payments/:id/void', { config: { auth: 'admin' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    ctx.ledger.voidPayment(Number((request.params as { id: string }).id), ledgerActor(request), body.reason || 'void');
    return { ok: true };
  });

  app.get('/api/menu', { config: { auth: 'user' } }, async () => ctx.catalog.menu());
  app.get('/api/products', { config: { auth: 'staff' } }, async (request) => {
    const query = z
      .object({ q: z.string().optional(), categoryId: z.coerce.number().optional(), archived: z.coerce.boolean().optional() })
      .parse(request.query);
    return { products: ctx.catalog.listAdmin(query) };
  });
  app.post('/api/products', { config: { auth: 'staff', capability: 'products.edit' } }, async (request, reply) => {
    const body = z
      .object({
        name: z.record(z.string(), z.string()),
        priceMinor: z.number().int().min(0),
        categoryId: z.number().int().optional(),
        sku: z.string().max(40).optional(),
        stockCount: z.number().int().nullable().optional(),
        available: z.boolean().optional(),
      })
      .parse(request.body);
    const id = ctx.catalog.create({
      name: body.name as I18nMap,
      priceMinor: body.priceMinor,
      category_id: body.categoryId ?? null,
      sku: body.sku,
      stock_count: body.stockCount ?? null,
      stock_mode: body.stockCount == null ? 'none' : 'count',
      available: body.available === false ? 0 : 1,
    });
    return reply.code(201).send({ id });
  });
  app.patch('/api/products/:id', { config: { auth: 'staff', capability: 'products.edit' } }, async (request) => {
    const body = z
      .object({
        name: z.record(z.string(), z.string()).optional(),
        description: z.record(z.string(), z.string()).optional(),
        priceMinor: z.number().int().min(0).optional(),
        promoPriceMinor: z.number().int().min(0).nullable().optional(),
        stockCount: z.number().int().min(0).nullable().optional(),
        stockMode: z.enum(['none', 'count']).optional(),
        categoryId: z.number().int().nullable().optional(),
        available: z.boolean().optional(),
        featured: z.boolean().optional(),
        featuredRank: z.number().int().optional(),
        featuredUntil: z.number().int().nullable().optional(),
        sku: z.string().max(40).nullable().optional(),
        sort: z.number().int().optional(),
      })
      .parse(request.body);
    ctx.catalog.patch(Number((request.params as { id: string }).id), body);
    return { ok: true };
  });
  app.delete('/api/products/:id', { config: { auth: 'staff', capability: 'products.edit' } }, async (request) => {
    ctx.catalog.archive(Number((request.params as { id: string }).id), true);
    return { ok: true };
  });
  app.post('/api/products/:id/image', { config: { auth: 'staff', capability: 'products.edit' } }, async (request) => {
    const bytes = await readUpload(request, 5 * 1024 * 1024);
    const file = await storeImage(ctx.paths.productImagesDir, bytes, 800, 800);
    ctx.catalog.setImage(Number((request.params as { id: string }).id), file);
    return { file };
  });
  app.get('/api/product-images/:name', { config: { auth: 'public' } }, async (request, reply) => {
    const name = safeName((request.params as { name: string }).name);
    return reply.type('image/webp').header('x-content-type-options', 'nosniff').send(createReadStream(path.join(ctx.paths.productImagesDir, name)));
  });
  app.get('/api/categories', { config: { auth: 'user' } }, async () => ({ categories: ctx.catalog.categories() }));
  app.post('/api/categories', { config: { auth: 'staff', capability: 'products.edit' } }, async (request, reply) => {
    const body = z.object({ name: z.record(z.string(), z.string()), sort: z.number().int().optional() }).parse(request.body);
    const id = ctx.catalog.saveCategory(body.name as I18nMap, body.sort ?? 0);
    return reply.code(201).send({ id });
  });
  app.get('/api/products/export.csv', { config: { auth: 'staff', capability: 'products.edit' } }, async (_request, reply) => {
    return reply.type('text/csv; charset=utf-8').send(ctx.catalog.exportCsv());
  });
  app.get('/api/products/export.json', { config: { auth: 'staff', capability: 'products.edit' } }, async () => JSON.parse(ctx.catalog.exportJson()) as unknown);
  app.get('/api/products/template.csv', { config: { auth: 'staff' } }, async (_request, reply) => {
    return reply.type('text/csv; charset=utf-8').send(ctx.catalog.templateCsv());
  });
  app.post('/api/products/import/dry-run', { config: { auth: 'staff', capability: 'products.edit' } }, async (request) => {
    const body = z.object({ text: z.string().max(5_000_000), kind: z.enum(['csv', 'json']) }).parse(request.body);
    return ctx.catalog.dryRun(body.text, body.kind, request.staffId);
  });
  app.post('/api/products/import/apply', { config: { auth: 'staff', capability: 'products.edit' } }, async (request) => {
    const body = z
      .object({
        planId: z.string().min(1),
        mode: z.enum(['merge', 'replace']),
        skipInvalid: z.boolean().optional(),
        confirm: z.string().optional(),
      })
      .parse(request.body);
    return ctx.catalog.apply(body.planId, body.mode, Boolean(body.skipInvalid), body.confirm, request.staffId);
  });

  app.get('/api/tables', { config: { auth: 'user' } }, async () => ({
    tables: ctx.ordering.listTables(),
    nextLabel: ctx.floor.nextFreeLabel(),
  }));
  app.post('/api/tables', { config: { auth: 'staff', capability: 'tables.staff' } }, async (request, reply) => {
    const body = z.object({ label: z.string().min(1).max(40), seats: z.number().int().min(1).max(50) }).parse(request.body);
    const id = ctx.ordering.createFloorTable(body.label, body.seats);
    return reply.code(201).send({ id });
  });
  app.post('/api/tables/open', { config: { auth: 'user' } }, async (request, reply) => {
    const body = openTableSchema.parse(request.body ?? {});
    return reply.code(201).send(ctx.ordering.open(actorOf(request), body));
  });
  app.post('/api/tables/adhoc', { config: { auth: 'user' } }, async (request, reply) => {
    const body = adhocTableSchema.parse(request.body);
    return reply.code(201).send(ctx.ordering.adhoc(actorOf(request), body.name, body.seats));
  });
  app.post('/api/tables/:id/join', { config: { auth: 'user' } }, async (request) =>
    ctx.ordering.join(actorOf(request), Number((request.params as { id: string }).id)),
  );
  app.post('/api/tables/:id/members/:userId', { config: { auth: 'user' } }, async (request) => {
    const params = request.params as { id: string; userId: string };
    const body = z.object({ action: z.enum(['approve', 'deny', 'remove', 'promote']) }).parse(request.body);
    ctx.ordering.decideMember(actorOf(request), Number(params.id), params.userId, body.action);
    return { ok: true };
  });
  app.post('/api/tables/:id/leave', { config: { auth: 'user' } }, async (request) => {
    ctx.ordering.leave(request.userId!, Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.get('/api/me/table', { config: { auth: 'user' } }, async (request) => ctx.ordering.myTable(request.userId!));
  app.post('/api/tables/:id/move', { config: { auth: 'staff', capability: 'tables.staff' } }, async (request) => {
    const body = z.object({ toTableId: z.number().int().positive() }).parse(request.body);
    ctx.ordering.moveSession(Number((request.params as { id: string }).id), body.toTableId);
    return { ok: true };
  });
  app.post('/api/orders', { config: { auth: 'user' } }, async (request, reply) => {
    const body = orderSchema.parse(request.body);
    const hit = runIdempotent(ctx.db, headerKey(request.headers), request.userId ?? 'guest', 'POST /api/orders', () => {
      const result = ctx.ordering.place(actorOf(request), body, headerKey(request.headers) ?? null);
      return { status: 201, body: result };
    });
    return send(reply, hit.status, hit.body);
  });
  app.get('/api/orders', { config: { auth: 'staff' } }, async () => {
    const party = currentParty(ctx.db);
    if (!party) return { orders: [] };
    const orders = ctx.db.prepare('SELECT * FROM orders WHERE party_id = ? ORDER BY id DESC LIMIT 200').all(party.id) as {
      id: number;
    }[];
    return {
      orders: orders.map((order) => ({
        ...order,
        items: ctx.db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id),
      })),
    };
  });
  app.post('/api/orders/:id/accept', { config: { auth: 'staff' } }, async (request) => {
    ctx.ordering.transition(Number((request.params as { id: string }).id), 'accept', ledgerActor(request));
    return { ok: true };
  });
  app.post('/api/orders/:id/serve', { config: { auth: 'staff' } }, async (request) => {
    ctx.ordering.transition(Number((request.params as { id: string }).id), 'serve', ledgerActor(request));
    return { ok: true };
  });
  app.post('/api/orders/:id/deliver', { config: { auth: 'staff', capability: 'orders.manage' } }, async (request) => {
    const body = z
      .object({
        lines: z.array(z.object({ itemId: z.number().int().positive(), qty: z.number().int().min(0).max(20) })).min(1),
      })
      .parse(request.body);
    return ctx.ordering.deliver(Number((request.params as { id: string }).id), body.lines, ledgerActor(request));
  });
  app.post('/api/orders/:id/cancel', { config: { auth: 'user' } }, async (request) => {
    const body = reasonSchema.parse(request.body ?? {});
    ctx.ordering.transition(Number((request.params as { id: string }).id), 'cancel', ledgerActor(request), body.reason);
    return { ok: true };
  });

  app.get('/api/floor/plans', { config: { auth: 'staff' } }, async () => {
    ctx.floor.ensureAreas();
    return { plans: ctx.floor.plans() };
  });
  app.get('/api/floor/view', { config: { auth: 'user' } }, async () => ctx.floor.browse());
  app.post('/api/floor/plans', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = z.object({ name: z.string().min(1).max(80) }).parse(request.body);
    return reply.code(201).send({ id: ctx.floor.createPlan(body.name) });
  });
  app.put('/api/floor/plans/:id', { config: { auth: 'admin' } }, async (request) => {
    const body = z
      .object({
        baseRev: z.number().int(),
        tables: z.array(z.record(z.string(), z.unknown())),
        zones: z.array(z.record(z.string(), z.unknown())),
        items: z.array(z.record(z.string(), z.unknown())),
      })
      .parse(request.body);
    return ctx.floor.saveLayout(Number((request.params as { id: string }).id), body.baseRev, body as never);
  });
  app.post('/api/floor/plans/:id/publish', { config: { auth: 'admin' } }, async (request) => {
    ctx.floor.publish(Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.get('/api/floor/plans/:id/live', { config: { auth: 'staff' } }, async (request) =>
    ctx.floor.live(Number((request.params as { id: string }).id)),
  );
  app.get('/api/floor/qr.pdf', { config: { auth: 'staff' } }, async (request, reply) => {
    const query = z.object({ tableId: z.coerce.number().int().positive().optional() }).parse(request.query);
    const venue = ctx.events.publicVenue();
    const base = ctx.settings.get('base_url_override') || ctx.net.origin();
    const listed = ctx.ordering.listTables().filter((table) => !query.tableId || table.id === query.tableId);
    const tables = listed.map((table) => ({
      label: table.label,
      url: `${base}/?table=${table.qrToken}`,
    }));
    const pdf = await renderTableQrPdf(tables, venue.name);
    return reply.type('application/pdf').send(pdf);
  });

  app.get('/api/thread', { config: { auth: 'user' } }, async (request) => ctx.messages.threadFor(request.userId!));
  app.post('/api/messages', { config: { auth: 'user' } }, async (request, reply) => {
    const body = messageSchema.parse(request.body);
    const id = ctx.messages.postGuest(request.userId!, body.kind ?? 'text', body.body);
    return reply.code(201).send({ id });
  });
  app.post('/api/thread/seen', { config: { auth: 'user' } }, async (request) => {
    ctx.messages.guestSeen(request.userId!);
    return { ok: true };
  });
  app.get('/api/threads', { config: { auth: 'staff' } }, async (request) => {
    const query = z.object({ status: z.string().optional() }).parse(request.query);
    return { threads: ctx.messages.listThreads(query.status) };
  });
  app.get('/api/threads/:id', { config: { auth: 'staff' } }, async (request) => ({
    messages: ctx.messages.messages(Number((request.params as { id: string }).id)),
  }));
  app.post('/api/threads/:id/reply', { config: { auth: 'staff' } }, async (request, reply) => {
    const body = z.object({ body: z.string().trim().min(1).max(500) }).parse(request.body);
    const id = ctx.messages.postStaff(Number((request.params as { id: string }).id), request.staffId!, body.body);
    return reply.code(201).send({ id });
  });
  app.post('/api/threads/:id/handled', { config: { auth: 'staff' } }, async (request) => {
    const body = z.object({ handled: z.boolean() }).parse(request.body);
    ctx.messages.setHandled(Number((request.params as { id: string }).id), request.staffId!, body.handled);
    return { ok: true };
  });
  app.get('/api/announcements', { config: { auth: 'public' } }, async () => ({ announcements: ctx.messages.activeAnnouncements() }));
  app.post('/api/announcements', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = announcementSchema.parse(request.body);
    const id = ctx.messages.announce(body.text, body.expiresAt, request.staffId!);
    return reply.code(201).send({ id });
  });
  app.delete('/api/announcements/:id', { config: { auth: 'admin' } }, async (request) => {
    ctx.messages.deleteAnnouncement(Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.get('/api/canned-replies', { config: { auth: 'staff' } }, async () => ({ replies: ctx.messages.canned() }));
  app.post('/api/canned-replies', { config: { auth: 'staff' } }, async (request, reply) => {
    const body = z.object({ text: z.record(z.string(), z.string()), sort: z.number().int().optional() }).parse(request.body);
    return reply.code(201).send({ id: ctx.messages.saveCanned(body.text as I18nMap, body.sort ?? 0) });
  });

  app.get('/api/sponsor-image/:id', { config: { auth: 'public' } }, async (request, reply) => {
    const id = z.coerce.number().int().positive().parse((request.params as { id: string }).id);
    const row = ctx.db.prepare('SELECT image_file FROM sponsors WHERE id = ?').get(id) as { image_file: string } | undefined;
    if (!row?.image_file || !/^[a-f0-9]+(_thumb)?\.webp$/.test(row.image_file)) {
      throw new HttpError(404, 'NOT_FOUND', 'Image not found');
    }
    const file = path.join(ctx.paths.sponsorImagesDir, row.image_file);
    return reply.type('image/webp').header('x-content-type-options', 'nosniff').send(createReadStream(file));
  });
  app.get('/api/product-image/:id/:size', { config: { auth: 'public' } }, async (request, reply) => {
    const params = z.object({ id: z.coerce.number().int().positive(), size: z.enum(['full', 'thumb']) }).parse(request.params);
    const row = ctx.db.prepare('SELECT image_file FROM products WHERE id = ?').get(params.id) as { image_file: string | null } | undefined;
    if (!row?.image_file || !/^[a-f0-9]+(_thumb)?\.webp$/.test(row.image_file)) {
      throw new HttpError(404, 'NOT_FOUND', 'Image not found');
    }
    const name = params.size === 'thumb' ? row.image_file.replace(/\.webp$/, '_thumb.webp') : row.image_file;
    return reply.type('image/webp').header('x-content-type-options', 'nosniff').send(createReadStream(path.join(ctx.paths.productImagesDir, name)));
  });
  app.get('/api/sponsors/active', { config: { auth: 'user' } }, async (request) => ({
    sponsors: ctx.sponsors.active(Boolean(request.staffId) || request.isAdmin),
  }));
  app.post('/api/sponsors/stats', { config: { auth: 'user' } }, async (request) => {
    const body = z
      .object({
        impressions: z.array(z.object({ id: z.number().int(), n: z.number().int().min(1).max(20) })).max(20),
        clicks: z.array(z.number().int()).max(20),
      })
      .parse(request.body);
    ctx.sponsors.record(request.userId!, body.impressions, body.clicks);
    return { ok: true };
  });
  app.get('/api/sponsors', { config: { auth: 'staff', capability: 'sponsors.manage' } }, async () => ({
    sponsors: ctx.db.prepare('SELECT * FROM sponsors ORDER BY id').all(),
  }));
  app.post('/api/sponsors', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(80),
        linkUrl: z.string().max(300).nullable().optional(),
        alt: z.record(z.string(), z.string()).optional(),
        weight: z.number().int().min(1).max(100).optional(),
        placement: z.enum(['guest', 'tv', 'both']).optional(),
      })
      .parse(request.body);
    const id = ctx.sponsors.create({ name: body.name, linkUrl: body.linkUrl, alt: body.alt as I18nMap, weight: body.weight ?? 1 });
    if (body.placement) ctx.sponsors.patch(id, { placement: body.placement });
    return reply.code(201).send({ id });
  });
  app.post('/api/sponsors/:id/image', { config: { auth: 'admin' } }, async (request) => {
    const bytes = await readUpload(request, 300 * 1024);
    const file = await storeImage(ctx.paths.sponsorImagesDir, bytes, 1280, 200, 300 * 1024);
    ctx.sponsors.setImage(Number((request.params as { id: string }).id), file);
    return { file };
  });
  app.patch('/api/sponsors/:id', { config: { auth: 'admin' } }, async (request) => {
    ctx.sponsors.patch(Number((request.params as { id: string }).id), request.body as Record<string, unknown>);
    return { ok: true };
  });
  app.get('/api/sponsors/stats', { config: { auth: 'staff' } }, async () => ctx.sponsors.stats(currentParty(ctx.db)?.id));

  app.get('/api/notifications', { config: { auth: 'staff' } }, async (request) => {
    const query = z.object({ open: z.coerce.boolean().optional() }).parse(request.query);
    return { notifications: ctx.notifications.list(query.open !== false) };
  });
  app.post('/api/notifications/:id/resolve', { config: { auth: 'staff' } }, async (request) => {
    ctx.notifications.resolve(Number((request.params as { id: string }).id), request.staffId);
    return { ok: true };
  });
  app.post('/api/notifications/resolve-all', { config: { auth: 'staff' } }, async (request) => {
    const body = z.object({ tableSessionId: z.number().int().optional() }).parse(request.body ?? {});
    ctx.notifications.resolveAll(body.tableSessionId, request.staffId);
    return { ok: true };
  });

  app.get('/api/events/:id/report', { config: { auth: 'staff', capability: 'reports.view' } }, async (request) =>
    buildReport(ctx.db, ctx.settings, (request.params as { id: string }).id),
  );
  app.get('/api/events/:id/report.csv.zip', { config: { auth: 'staff', capability: 'reports.view' } }, async (request, reply) => {
    const report = buildReport(ctx.db, ctx.settings, (request.params as { id: string }).id);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      archive.on('data', (chunk: Buffer) => chunks.push(chunk));
      archive.on('end', () => resolve(Buffer.concat(chunks)));
      archive.on('error', reject);
    });
    for (const file of reportCsv(report)) archive.append(file.body, { name: file.name });
    await archive.finalize();
    const zip = await done;
    return reply.type('application/zip').header('content-disposition', 'attachment; filename="report.zip"').send(zip);
  });
  app.get('/api/events/:id/report.pdf', { config: { auth: 'staff', capability: 'reports.view' } }, async (request, reply) => {
    const report = buildReport(ctx.db, ctx.settings, (request.params as { id: string }).id);
    const pdf = await renderReportPdf(report);
    return reply.type('application/pdf').send(pdf);
  });
  app.get('/api/ledger/verify', { config: { auth: 'owner' } }, async () => ctx.ledger.verifyChain());

  app.post('/api/backup', { config: { auth: 'admin' } }, async () => ({
    path: ctx.backup.create('manual'),
    lowDisk: ctx.backup.lowDisk(),
  }));
  app.get('/api/backup', { config: { auth: 'admin' } }, async () => ({ files: ctx.backup.list(), lowDisk: ctx.backup.lowDisk() }));
  app.post('/api/backup/restore', { config: { auth: 'admin' } }, async (request) => {
    const body = z.object({ file: z.string().min(1).max(200) }).parse(request.body);
    try {
      ctx.backup.stageRestore(body.file);
    } catch {
      throw new HttpError(400, 'VALIDATION', 'That backup cannot be restored');
    }
    return { ok: true, restartRequired: true };
  });
  app.post('/api/retention/run', { config: { auth: 'owner' } }, async () => runRetention(ctx.db, ctx.settings, ctx.audit));
  app.post('/api/users/:id/erase', { config: { auth: 'owner' } }, async (request) => {
    eraseUser(ctx.db, (request.params as { id: string }).id, ctx.audit, request.staffId);
    return { ok: true };
  });
  app.get('/api/onboarding', { config: { auth: 'staff' } }, async () => ({ steps: onboarding(ctx.db, ctx.settings) }));
  app.post('/api/demo', { config: { auth: 'owner' } }, async () => seedDemo(ctx.db, ctx.catalog, ctx.ordering));
}

function assertStaffCharge(
  ctx: HostContext,
  request: FastifyRequest,
  tabId: number,
  kind: 'manual' | 'discount' | 'tip',
  amountMinor: number,
): void {
  const role = request.staffRole;
  if ((kind === 'manual' || kind === 'tip') && role === 'waiter') {
    throw new HttpError(403, 'FORBIDDEN', 'Only an admin can add that');
  }
  if (kind !== 'discount') return;
  if (amountMinor >= 0) throw new HttpError(400, 'VALIDATION', 'A discount must be a negative amount');
  const balance = ctx.ledger.balance(tabId);
  if (balance + amountMinor < 0) {
    throw new HttpError(400, 'VALIDATION', 'A discount cannot take the tab below zero');
  }
  if (role !== 'waiter') return;
  const pct = ctx.settings.get('waiter_max_discount_pct');
  const rows = ctx.db
    .prepare('SELECT kind, amount_minor FROM charges WHERE tab_id = ? AND voided_at IS NULL')
    .all(tabId) as { kind: string; amount_minor: number }[];
  const gross = rows.filter((row) => row.amount_minor > 0).reduce((sum, row) => sum + row.amount_minor, 0);
  const already = rows.filter((row) => row.kind === 'discount').reduce((sum, row) => sum + Math.abs(row.amount_minor), 0);
  const cap = Math.floor((gross * pct) / 100);
  if (Math.abs(amountMinor) + already > cap) {
    throw new HttpError(403, 'FORBIDDEN', 'That discount is over the waiter cap');
  }
}

function voidStaffCharge(ctx: HostContext, request: FastifyRequest, chargeId: number, reason: string): void {
  const actor = ledgerActor(request);
  const run = ctx.db.transaction(() => {
    const row = ctx.db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId) as
      | {
          id: number;
          kind: string;
          user_id: string | null;
          ref_type: string | null;
          ref_id: string | null;
          qty: number;
          created_by: string | null;
          voided_at: number | null;
        }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Charge not found');
    if (row.voided_at) throw new HttpError(409, 'CONFLICT', 'Charge is already void');
    if (actor.type === 'waiter') {
      if (row.created_by !== actor.id) throw new HttpError(403, 'FORBIDDEN', 'You can only void your own entries');
      if (row.ref_type === 'order' && row.ref_id) {
        const order = ctx.db.prepare('SELECT status FROM orders WHERE id = ?').get(Number(row.ref_id)) as
          | { status: string }
          | undefined;
        if (order?.status === 'served') throw new HttpError(403, 'FORBIDDEN', 'You can only void your own entries');
      }
    } else if (actor.type !== 'admin' && actor.type !== 'owner') {
      throw new HttpError(403, 'FORBIDDEN', 'You cannot void that');
    }
    ctx.ledger.voidCharge(chargeId, actor, reason);
    if (row.kind === 'tokens' && row.user_id) {
      const party = currentParty(ctx.db);
      let tokens = row.qty;
      if (row.ref_type === 'token_purchase' && row.ref_id) {
        const purchase = ctx.db.prepare('SELECT tokens FROM token_purchases WHERE id = ?').get(Number(row.ref_id)) as
          | { tokens: number }
          | undefined;
        if (purchase) tokens = purchase.tokens;
      }
      if (party) {
        const balance = ctx.ledger.tokenBalance(party.id, row.user_id);
        const delta = -Math.min(balance, tokens);
        if (delta < 0) {
          ctx.ledger.tokenDelta({
            partyId: party.id,
            userId: row.user_id,
            delta,
            reason: 'refund',
            refType: 'charge',
            refId: String(chargeId),
            note: reason,
            actor,
          });
        }
      }
    }
  });
  run();
}
