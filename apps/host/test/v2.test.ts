import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/index.js';
import { buildServer } from '../src/http/server.js';
import { deriveTableState } from '../src/services/derive-table.js';
import { effectivePrice, inWindow } from '../src/services/schedule.js';
import { bearer, prepareHost } from './session.js';

const tokenConfig = {
  priceMinor: 100,
  paidPriority: 'none',
  maxPaidPending: 5,
  unspentTokensAtEnd: 'expire',
  requestTtlMin: 30,
  packs: [],
};

describe('party v2', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-v2-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    return app;
  }

  it('keeps guests out of staff routes and rejects a weak PIN', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const guest = await app.inject({ method: 'GET', url: '/api/staff', headers: bearer(session.userToken) });
    expect(guest.statusCode).toBe(403);
    const owner = await app.inject({ method: 'GET', url: '/api/staff', headers: bearer(session.adminToken) });
    expect(owner.statusCode).toBe(200);
    expect(owner.json().staff.some((row: { role: string }) => row.role === 'owner')).toBe(true);
    const weak = await app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: bearer(session.adminToken),
      payload: { displayName: 'Ivo', role: 'waiter', secret: '1234' },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('PIN_WEAK');
    const created = await app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: bearer(session.adminToken),
      payload: { displayName: 'Ivo', role: 'waiter', secret: '2580' },
    });
    expect(created.statusCode).toBe(201);
    const login = await app.inject({
      method: 'POST',
      url: '/api/staff/login',
      payload: { staffId: created.json().id, secret: '2580' },
    });
    expect(login.statusCode).toBe(200);
    const waiter = login.json().token as string;
    const members = await app.inject({ method: 'GET', url: '/api/members', headers: bearer(waiter) });
    expect(members.statusCode).toBe(200);
    const venue = await app.inject({
      method: 'PUT',
      url: '/api/venue',
      headers: bearer(waiter),
      payload: {
        venueName: 'Bar',
        currency: 'EUR',
        defaultLocale: 'hr',
        reportLocale: 'hr',
        accentColor: '#7c2d12',
        timezone: 'Europe/Zagreb',
        languagesEnabled: ['hr', 'en'],
      },
    });
    expect(venue.statusCode).toBe(403);
  });

  it('holds a pending guest to the join routes until staff approve', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { joinApproval: 'on' },
    });
    expect(patched.statusCode).toBe(200);
    const join = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Marko' },
    });
    expect(join.statusCode).toBe(201);
    expect(join.json().status).toBe('pending');
    const token = join.json().userToken as string;
    const queue = await app.inject({ method: 'GET', url: '/api/queue', headers: bearer(token) });
    expect(queue.statusCode).toBe(403);
    expect(queue.json().error.code).toBe('NOT_APPROVED');
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: bearer(token) });
    expect(me.statusCode).toBe(200);
    const userId = me.json().user.id as string;
    const approved = await app.inject({
      method: 'POST',
      url: `/api/members/${userId}/approve`,
      headers: bearer(session.adminToken),
    });
    expect(approved.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/queue', headers: bearer(token) });
    expect(after.statusCode).toBe(200);
  });

  it('lets guests see Rock and not Rock2', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const root = app.ctx.db
      .prepare(`INSERT INTO library_roots(path, label, kind) VALUES ('/music', 'Music', 'folder')`)
      .run();
    const rootId = Number(root.lastInsertRowid);
    const insert = app.ctx.db.prepare(
      `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, added_at) VALUES (?, ?, ?, 1, 1, ?, 1)`,
    );
    insert.run(rootId, 'Rock/a.mp3', 'Rock', 'In Rock');
    insert.run(rootId, 'Rock2/b.mp3', 'Rock2', 'Not Rock');
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/sources',
      headers: bearer(session.adminToken),
      payload: { mode: 'allowlist', allowGuestUploads: true, allowlist: [{ rootId, relDir: 'Rock' }] },
    });
    expect(saved.statusCode).toBe(200);
    const guest = await app.inject({ method: 'GET', url: '/api/library/tracks', headers: bearer(session.userToken) });
    expect(guest.statusCode).toBe(200);
    const titles = guest.json().tracks.map((track: { title: string }) => track.title);
    expect(titles).toEqual(['In Rock']);
    const staff = await app.inject({ method: 'GET', url: '/api/library/tracks', headers: bearer(session.adminToken) });
    expect(staff.json().total).toBe(2);
  });

  it('freezes the limit taken at start and spends a token past that limit', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { perUserLimit: 1, partyMode: 'party' },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/tokens/config',
      headers: bearer(session.adminToken),
      payload: tokenConfig,
    });
    const started = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: bearer(session.adminToken),
      payload: { name: 'Saturday', mode: 'jukebox', modules: { tokens: true } },
    });
    expect(started.statusCode).toBe(201);
    const snap = app.ctx.db.prepare(`SELECT settings_snapshot FROM parties WHERE status = 'active'`).get() as {
      settings_snapshot: string;
    };
    expect(JSON.parse(snap.settings_snapshot).per_user_limit).toBe(1);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { perUserLimit: 9 },
    });
    expect(app.ctx.settings.event('per_user_limit')).toBe(1);
    const root = app.ctx.db
      .prepare(`INSERT INTO library_roots(path, label, kind) VALUES ('/music', 'Music', 'folder')`)
      .run();
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { allowDuplicates: true },
    });
    app.ctx.settings.set('player_mode', 'radio');
    const track = app.ctx.db
      .prepare(
        `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, added_at) VALUES (?, 'a.mp3', '', 1, 1, 'Song', 1)`,
      )
      .run(Number(root.lastInsertRowid));
    const first = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: bearer(session.userToken),
      payload: { trackId: Number(track.lastInsertRowid) },
    });
    expect(first.statusCode).toBe(201);
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: bearer(session.userToken),
      payload: { trackId: Number(track.lastInsertRowid) },
    });
    expect(blocked.statusCode, blocked.body).toBe(409);
    const purchase = await app.inject({
      method: 'POST',
      url: '/api/tokens/purchase',
      headers: bearer(session.userToken),
      payload: { qty: 1 },
    });
    expect(purchase.statusCode).toBe(201);
    const approved = await app.inject({
      method: 'POST',
      url: `/api/tokens/purchases/${purchase.json().id}/approve`,
      headers: bearer(session.adminToken),
      payload: { settlement: 'cash' },
    });
    expect(approved.statusCode).toBe(200);
    const paid = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: bearer(session.userToken),
      payload: { trackId: Number(track.lastInsertRowid) },
    });
    expect(paid.statusCode).toBe(201);
    const row = app.ctx.db.prepare(`SELECT paid_token FROM queue_items ORDER BY id DESC LIMIT 1`).get() as {
      paid_token: number;
    };
    expect(row.paid_token).toBe(1);
  });

  it('rejects ledger edits, replays a payment, and balances the report', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: bearer(session.userToken) });
    const tab = app.ctx.ledger.personTab(app.ctx.queue.partyId, me.json().user.id as string);
    const key = 'pay-once-please';
    const first = await app.inject({
      method: 'POST',
      url: `/api/tabs/${tab}/charges`,
      headers: { ...bearer(session.adminToken), 'idempotency-key': 'charge-once' },
      payload: { kind: 'manual', description: 'Water', amountMinor: 250 },
    });
    expect(first.statusCode).toBe(201);
    expect(() => app.ctx.db.prepare('UPDATE charges SET amount_minor = 1 WHERE id = ?').run(first.json().id)).toThrow();
    const pay = await app.inject({
      method: 'POST',
      url: `/api/tabs/${tab}/payments`,
      headers: { ...bearer(session.adminToken), 'idempotency-key': key },
      payload: { amountMinor: 250, method: 'cash' },
    });
    const again = await app.inject({
      method: 'POST',
      url: `/api/tabs/${tab}/payments`,
      headers: { ...bearer(session.adminToken), 'idempotency-key': key },
      payload: { amountMinor: 250, method: 'cash' },
    });
    expect(again.json()).toEqual(pay.json());
    const count = app.ctx.db.prepare('SELECT count(*) AS n FROM payments').get() as { n: number };
    expect(count.n).toBe(1);
    const report = await app.inject({
      method: 'GET',
      url: `/api/events/${app.ctx.queue.partyId}/report`,
      headers: bearer(session.adminToken),
    });
    expect(report.json().invariant.owed).toBe(report.json().invariant.charges - report.json().invariant.payments);
    expect(report.json().invariant.owed).toBe(0);
  });

  it('prices an order from the menu, not from the client', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const started = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: bearer(session.adminToken),
      payload: { name: 'Bar', mode: 'jukebox', modules: { ordering: true } },
    });
    expect(started.statusCode).toBe(201);
    const created = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: bearer(session.adminToken),
      payload: { name: { en: 'Beer', hr: 'Pivo' }, priceMinor: 350 },
    });
    const table = await app.inject({
      method: 'POST',
      url: '/api/tables',
      headers: bearer(session.adminToken),
      payload: { label: '1', seats: 4 },
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/tables/open',
      headers: bearer(session.userToken),
      payload: { tableId: table.json().id },
    });
    const order = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { ...bearer(session.userToken), 'idempotency-key': 'order-beer-1' },
      payload: { tableSessionId: opened.json().sessionId, items: [{ productId: created.json().id, qty: 2 }] },
    });
    expect(order.statusCode).toBe(201);
    expect(order.json().totalMinor).toBe(700);
  });

  it('upgrades a phase-11 database', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-up-'));
    dirs.push(dir);
    const dbPath = path.join(dir, 'hrvatko.sqlite');
    const raw = new Database(dbPath);
    const migrationDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/db/migrations');
    const files = (await fs.readdir(migrationDir)).filter((name) => name < '0007' && name.endsWith('.sql')).sort();
    for (const file of files) {
      raw.exec(await fs.readFile(path.join(migrationDir, file), 'utf8'));
      raw.prepare('INSERT INTO schema_migrations(id, applied_at) VALUES (?, ?)').run(file, Date.now());
    }
    raw.close();
    const upgraded = openDatabase(dbPath);
    const staff = upgraded.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'staff'`).get();
    const column = upgraded.prepare(`PRAGMA table_info(parties)`).all() as { name: string }[];
    expect(staff).toBeTruthy();
    expect(column.some((item) => item.name === 'settings_snapshot')).toBe(true);
    upgraded.close();
  });

  it('derives table colour and happy-hour price', () => {
    expect(deriveTableState({ open: true, billRequested: true, newOrders: 2, acceptedOrders: 0, balanceMinor: 100, notifications: [] }).state).toBe('bill');
    expect(
      deriveTableState({
        open: true,
        billRequested: false,
        newOrders: 0,
        acceptedOrders: 0,
        balanceMinor: 0,
        notifications: [
          { type: 'message', id: 1 },
          { type: 'message', id: 2 },
          { type: 'message', id: 3 },
          { type: 'message', id: 4 },
        ],
      }).overflow,
    ).toBe(1);
    const noon = Date.parse('2026-06-01T10:30:00Z');
    expect(inWindow({ now: noon, timeZone: 'Europe/Zagreb', daysMask: 127, timeFrom: '12:00', timeTo: '14:00' })).toBe(true);
    expect(
      effectivePrice(
        { price_minor: 400, promo_price_minor: 200, promo_starts_at: null, promo_ends_at: null, promo_days_mask: 127, promo_time_from: '12:00', promo_time_to: '14:00' },
        noon,
        'Europe/Zagreb',
      ).priceMinor,
    ).toBe(200);
  });
});
