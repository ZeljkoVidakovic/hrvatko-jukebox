import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { sanitiseName } from '../src/services/names.js';
import { isBlockedHost } from '../src/services/radio.js';
import { bearer, prepareHost } from './session.js';

const fakeMpv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/fake-mpv.ts');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

describe('release fixes', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    delete process.env.FAKE_MPV_CRASH_AFTER_MS;
    delete process.env.FAKE_MPV_CRASH_FLAG;
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  async function boot() {
    if (process.env.HJ_DISABLE_PLAYER !== '0') process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-rel-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    return app;
  }

  it('strips leading dots and reserves the temp folder name', () => {
    expect(sanitiseName('../../Boris', 40)).toBe('_.._Boris');
    expect(sanitiseName('.hidden', 40)).toBe('hidden');
    expect(sanitiseName('.tmp', 40)).toBe('Guest');
    expect(sanitiseName('tmp', 40)).toBe('Guest');
  });

  it('blocks private icon hosts', () => {
    expect(isBlockedHost('127.0.0.1')).toBe(true);
    expect(isBlockedHost('169.254.169.254')).toBe(true);
    expect(isBlockedHost('10.1.1.1')).toBe(true);
    expect(isBlockedHost('localhost')).toBe(true);
    expect(isBlockedHost('example.com')).toBe(false);
  });

  it('lets a correct localhost login through after many bad LAN guesses', async () => {
    const app = await boot();
    await prepareHost(app);
    for (let i = 0; i < 25; i += 1) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: `wrong-${i}` },
        remoteAddress: '10.8.8.8',
      });
      expect([401, 429]).toContain(bad.statusCode);
    }
    const ok = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { password: 'correct-horse' },
      remoteAddress: '127.0.0.1',
    });
    expect(ok.statusCode).toBe(200);
  });

  it('advertises PATCH for the Capacitor origin', async () => {
    const app = await boot();
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/admin/settings',
      headers: {
        origin: 'capacitor://localhost',
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'content-type,authorization',
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('PATCH');
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('DELETE');
  });

  it('rejects a float price and a numeric string', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const created = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: bearer(session.adminToken),
      payload: { name: { en: 'Beer' }, priceMinor: 350 },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as number;
    const floated = await app.inject({
      method: 'PATCH',
      url: `/api/products/${id}`,
      headers: bearer(session.adminToken),
      payload: { priceMinor: 2.555 },
    });
    expect(floated.statusCode).toBe(400);
    const text = await app.inject({
      method: 'PATCH',
      url: `/api/products/${id}`,
      headers: bearer(session.adminToken),
      payload: { priceMinor: '350' },
    });
    expect(text.statusCode).toBe(400);
    const row = app.ctx.db.prepare('SELECT price_minor FROM products WHERE id = ?').get(id) as { price_minor: number };
    expect(row.price_minor).toBe(350);
  });

  it('stops a waiter voiding someone else, cancelling their order, and over-discounting', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const waiter = await app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: bearer(session.adminToken),
      payload: { displayName: 'Ivo', role: 'waiter', secret: '2580' },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/staff/login',
      payload: { staffId: waiter.json().id, secret: '2580' },
    });
    const token = login.json().token as string;
    await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: bearer(session.adminToken),
      payload: { name: 'Bar', mode: 'jukebox', modules: { ordering: true, jukebox: true } },
    });
    const product = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: bearer(session.adminToken),
      payload: { name: { en: 'Beer' }, priceMinor: 350 },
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
      headers: { ...bearer(session.userToken), 'idempotency-key': 'order-rel-1' },
      payload: { tableSessionId: opened.json().sessionId, items: [{ productId: product.json().id, qty: 2 }] },
    });
    expect(order.statusCode, order.body).toBe(201);
    const charge = app.ctx.db
      .prepare(`SELECT id, tab_id FROM charges WHERE ref_type = 'order' AND voided_at IS NULL`)
      .get() as { id: number; tab_id: number };
    const voided = await app.inject({
      method: 'POST',
      url: `/api/charges/${charge.id}/void`,
      headers: bearer(token),
      payload: { reason: 'no' },
    });
    expect(voided.statusCode).toBe(403);
    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.json().orderId}/cancel`,
      headers: bearer(token),
      payload: { reason: 'no' },
    });
    expect(cancelled.statusCode).toBe(403);
    const discount = await app.inject({
      method: 'POST',
      url: `/api/tabs/${charge.tab_id}/charges`,
      headers: { ...bearer(token), 'idempotency-key': 'discount-too-big' },
      payload: { kind: 'discount', description: 'oops', amountMinor: -100 },
    });
    expect(discount.statusCode).toBe(403);
    const balance = app.ctx.ledger.balance(charge.tab_id);
    expect(balance).toBe(700);
  });

  it('blocks checkout past stock and bills only what was delivered', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: bearer(session.adminToken),
      payload: { name: 'Bar', mode: 'jukebox', modules: { ordering: true, jukebox: true } },
    });
    const product = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: bearer(session.adminToken),
      payload: { name: { en: 'Cola' }, priceMinor: 200, stockCount: 1 },
    });
    const table = await app.inject({
      method: 'POST',
      url: '/api/tables',
      headers: bearer(session.adminToken),
      payload: { label: '2', seats: 4 },
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/tables/open',
      headers: bearer(session.userToken),
      payload: { tableId: table.json().id },
    });
    const sessionId = opened.json().sessionId as number;
    const tooMany = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { ...bearer(session.userToken), 'idempotency-key': 'stock-block' },
      payload: { tableSessionId: sessionId, items: [{ productId: product.json().id, qty: 2 }] },
    });
    expect(tooMany.statusCode, tooMany.body).toBe(409);
    expect(tooMany.json().error.code, tooMany.body).toBe('STOCK');
    const order = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { ...bearer(session.userToken), 'idempotency-key': 'stock-ok' },
      payload: { tableSessionId: sessionId, items: [{ productId: product.json().id, qty: 1 }] },
    });
    expect(order.statusCode).toBe(201);
    const item = app.ctx.db.prepare('SELECT id FROM order_items WHERE order_id = ?').get(order.json().orderId) as {
      id: number;
    };
    const delivered = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.json().orderId}/deliver`,
      headers: bearer(session.adminToken),
      payload: { lines: [{ itemId: item.id, qty: 0 }] },
    });
    expect(delivered.statusCode).toBe(200);
    expect(delivered.json().totalMinor).toBe(0);
    const stock = app.ctx.db.prepare('SELECT stock_count FROM products WHERE id = ?').get(product.json().id) as {
      stock_count: number;
    };
    expect(stock.stock_count).toBe(1);
    const live = app.ctx.db
      .prepare(`SELECT coalesce(sum(amount_minor), 0) AS n FROM charges WHERE voided_at IS NULL`)
      .get() as { n: number };
    expect(live.n).toBe(0);
  });

  it('charges a paid skip and moves the song up one place', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { partyMode: 'party', perUserLimit: 5, queueSkipEnabled: true, queueSkipPriceMinor: 150 },
    });
    const library = path.join(dirs[dirs.length - 1]!, 'skip-music');
    await fs.mkdir(library, { recursive: true });
    const src = path.join(fixtures, 'Češka', 'Cesarić - Cesarica.mp3');
    for (const name of ['a.mp3', 'b.mp3', 'c.mp3']) await fs.copyFile(src, path.join(library, name));
    const root = app.ctx.db
      .prepare(`INSERT INTO library_roots(path, label, kind) VALUES (?, 'Music', 'folder')`)
      .run(library);
    const rootId = Number(root.lastInsertRowid);
    const insert = app.ctx.db.prepare(
      `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, artist, added_at) VALUES (?, ?, '', 1, 1, ?, 'A', 1)`,
    );
    const a = Number(insert.run(rootId, 'a.mp3', 'First').lastInsertRowid);
    const b = Number(insert.run(rootId, 'b.mp3', 'Second').lastInsertRowid);
    const c = Number(insert.run(rootId, 'c.mp3', 'Third').lastInsertRowid);
    for (const trackId of [a, b, c]) {
      const added = await app.inject({
        method: 'POST',
        url: '/api/queue',
        headers: bearer(session.adminToken),
        payload: { trackId },
      });
      expect(added.statusCode).toBe(201);
    }
    const before = (await app.inject({ method: 'GET', url: '/api/queue', headers: bearer(session.userToken) })).json();
    const playing = before.nowPlaying?.id as number | undefined;
    const waiting = before.items as { id: number; track: { title: string } }[];
    const target = waiting.find((item) => item.track?.title === 'Third');
    expect(target, JSON.stringify({ playing, items: waiting, now: before.nowPlaying })).toBeTruthy();
    const skipped = await app.inject({
      method: 'POST',
      url: `/api/queue/${target!.id}/skip`,
      headers: { ...bearer(session.userToken), 'idempotency-key': 'skip-third-1' },
    });
    expect(skipped.statusCode, skipped.body).toBe(201);
    expect(skipped.json().amountMinor).toBe(150);
    const after = skipped.json().queue.items as { id: number; track: { title: string } }[];
    const titles = after.map((item) => item.track.title);
    const third = titles.indexOf('Third');
    const second = titles.indexOf('Second');
    expect(third).toBeGreaterThanOrEqual(0);
    expect(third).toBeLessThan(second);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: bearer(session.userToken) });
    const tab = app.ctx.ledger.personTab(app.ctx.queue.partyId, me.json().user.id as string);
    expect(app.ctx.ledger.balance(tab)).toBe(150);
    const report = await app.inject({
      method: 'GET',
      url: `/api/events/${app.ctx.queue.partyId}/report`,
      headers: bearer(session.adminToken),
    });
    expect(report.json().money.skips).toBe(150);
  });

  it('finds a library duplicate and still allows an underscore folder', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const root = app.ctx.db.prepare(`INSERT INTO library_roots(path, label, kind) VALUES ('/music', 'Music', 'folder')`).run();
    const rootId = Number(root.lastInsertRowid);
    app.ctx.db
      .prepare(
        `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, artist, sha256, added_at) VALUES (?, 'Hip_Hop/a.mp3', 'Hip_Hop', 1, 1, 'Čika', 'Đorđe', 'ab', 1)`,
      )
      .run(rootId);
    const found = await app.inject({
      method: 'GET',
      url: '/api/library/duplicates?title=' + encodeURIComponent('Čika') + '&artist=' + encodeURIComponent('Đorđe'),
      headers: bearer(session.userToken),
    });
    expect(found.statusCode).toBe(200);
    expect(found.json().likely).toBe(true);
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/sources',
      headers: bearer(session.adminToken),
      payload: { mode: 'allowlist', allowGuestUploads: true, allowlist: [{ rootId, relDir: 'Hip_Hop' }] },
    });
    expect(saved.statusCode).toBe(200);
  });

  it('keeps a waiter inside the song limit and lists staff by name', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: { partyMode: 'party', perUserLimit: 1 },
    });
    const created = await app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: bearer(session.adminToken),
      payload: { displayName: 'Ivo', role: 'waiter', secret: '2580' },
    });
    const picker = await app.inject({ method: 'GET', url: '/api/staff/picker' });
    expect(picker.statusCode).toBe(200);
    expect(picker.json().staff.some((row: { displayName: string; role?: string }) => row.displayName === 'Ivo' && !row.role)).toBe(
      true,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/staff/login',
      payload: { staffId: created.json().id, secret: '2580' },
    });
    const library = path.join(dirs[dirs.length - 1]!, 'limit-music');
    await fs.mkdir(library, { recursive: true });
    const src = path.join(fixtures, 'Češka', 'Cesarić - Cesarica.mp3');
    for (const name of ['a.mp3', 'b.mp3', 'c.mp3']) await fs.copyFile(src, path.join(library, name));
    const root = app.ctx.db
      .prepare(`INSERT INTO library_roots(path, label, kind) VALUES (?, 'Music', 'folder')`)
      .run(library);
    const insert = app.ctx.db.prepare(
      `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, added_at) VALUES (?, ?, '', 1, 1, ?, 1)`,
    );
    const ids = ['A', 'B', 'C'].map((title, index) =>
      Number(insert.run(Number(root.lastInsertRowid), `${'abc'[index]}.mp3`, title).lastInsertRowid),
    );
    const codes: number[] = [];
    for (const trackId of ids) {
      const added = await app.inject({
        method: 'POST',
        url: '/api/queue',
        headers: bearer(login.json().token as string),
        payload: { trackId },
      });
      codes.push(added.statusCode);
    }
    expect(codes[0]).toBe(201);
    expect(codes).toContain(409);
  });

  it('refuses to delete a library file and returns pending token requests', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const root = app.ctx.db.prepare(`INSERT INTO library_roots(path, label, kind) VALUES ('/music', 'Music', 'folder')`).run();
    const track = app.ctx.db
      .prepare(
        `INSERT INTO tracks(root_id, rel_path, rel_dir, size, mtime_ms, title, added_at) VALUES (?, 'a.mp3', '', 1, 1, 'A', 1)`,
      )
      .run(Number(root.lastInsertRowid));
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/admin/uploads/${Number(track.lastInsertRowid)}`,
      headers: bearer(session.adminToken),
    });
    expect(removed.statusCode).toBe(403);
    const still = app.ctx.db.prepare('SELECT missing FROM tracks WHERE id = ?').get(Number(track.lastInsertRowid)) as {
      missing: number;
    };
    expect(still.missing).toBe(0);
    await app.inject({
      method: 'PUT',
      url: '/api/tokens/config',
      headers: bearer(session.adminToken),
      payload: { priceMinor: 100, paidPriority: 'none', maxPaidPending: 5, unspentTokensAtEnd: 'expire', requestTtlMin: 30, packs: [] },
    });
    await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: bearer(session.adminToken),
      payload: { name: 'Songs', mode: 'jukebox', modules: { tokens: true, jukebox: true } },
    });
    const purchase = await app.inject({
      method: 'POST',
      url: '/api/tokens/purchase',
      headers: bearer(session.userToken),
      payload: { qty: 1 },
    });
    expect(purchase.statusCode, purchase.body).toBe(201);
    const list = await app.inject({
      method: 'GET',
      url: '/api/tokens/purchases?status=pending',
      headers: bearer(session.adminToken),
    });
    expect(list.json().purchases.length).toBe(1);
  });

  it('returns 400 when a floor table has no label and shows an uncategorised product', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const plan = await app.inject({
      method: 'POST',
      url: '/api/floor/plans',
      headers: bearer(session.adminToken),
      payload: { name: 'Room' },
    });
    const saved = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${plan.json().id}`,
      headers: bearer(session.adminToken),
      payload: { baseRev: 1, tables: [{ seats: 4 }], zones: [], items: [] },
    });
    expect(saved.statusCode).toBe(400);
    await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: bearer(session.adminToken),
      payload: { name: { en: 'Water' }, priceMinor: 100 },
    });
    const menu = await app.inject({ method: 'GET', url: '/api/menu', headers: bearer(session.userToken) });
    expect(menu.json().uncategorised.length).toBe(1);
  });

  it('resumes the current song after the player process dies', async () => {
    process.env.HJ_DISABLE_PLAYER = '0';
    process.env.PLAYER_BIN = fakeMpv;
    process.env.FAKE_MPV_DURATION_MS = '8000';
    process.env.FAKE_MPV_CRASH_AFTER_MS = '150';
    const flag = path.join(os.tmpdir(), `hj-crash-${process.pid}-${Date.now()}`);
    process.env.FAKE_MPV_CRASH_FLAG = flag;
    await fs.rm(flag, { force: true });
    const app = await boot();
    const session = await prepareHost(app);
    const library = path.join(dirs[dirs.length - 1]!, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      headers: bearer(session.adminToken),
      payload: { path: library },
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const tracks = await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: bearer(session.userToken) });
    const trackId = tracks.json().tracks[0].id as number;
    const added = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: bearer(session.adminToken),
      payload: { trackId },
    });
    expect(added.statusCode).toBe(201);
    const itemId = added.json().itemId as number;
    let status = '';
    for (let i = 0; i < 40; i += 1) {
      const row = app.ctx.db.prepare('SELECT status FROM queue_items WHERE id = ?').get(itemId) as { status: string };
      status = row.status;
      if (status === 'playing') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(status).toBe('playing');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const after = app.ctx.db.prepare('SELECT status FROM queue_items WHERE id = ?').get(itemId) as { status: string };
    expect(after.status).toBe('playing');
  });
});
