import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/index.js';
import { buildServer } from '../src/http/server.js';
import { resetAdminPassword } from '../src/reset-admin.js';
import { listHostFolders, safeResolve } from '../src/services/fs-browse.js';
import { bearer, prepareHost } from './session.js';

describe('0.5.0 batch B', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fsPromises.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-b-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    return { app, admin: bearer(session.adminToken), guest: bearer(session.userToken), dir, session };
  }

  it('requires admin for folder list after setup and normalises parent paths', async () => {
    const { app, admin } = await boot();
    const denied = await app.inject({ method: 'GET', url: '/api/admin/fs/list' });
    expect(denied.statusCode).toBe(401);
    const guest = await app.inject({
      method: 'GET',
      url: '/api/admin/fs/list',
      headers: bearer((await app.inject({ method: 'GET', url: '/api/hello' })).json().hostId),
    });
    expect(guest.statusCode).toBe(401);
    const listed = await app.inject({ method: 'GET', url: '/api/admin/fs/list', headers: admin });
    expect(listed.statusCode).toBe(200);
    expect(Array.isArray(listed.json().dirs)).toBe(true);

    const nested = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-fs-'));
    dirs.push(nested);
    const child = path.join(nested, 'music');
    await fsPromises.mkdir(child);
    const viaParent = listHostFolders(path.join(child, '..'));
    expect(path.resolve(viaParent.path)).toBe(path.resolve(nested));
    expect(() => safeResolve('//server/share')).toThrow(/not allowed/);
    expect(() => safeResolve('\\\\server\\share')).toThrow(/not allowed/);
  });

  it('lists setup folders on localhost before an admin password exists', async () => {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-b-setup-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const listed = await app.inject({ method: 'GET', url: '/api/admin/fs/list' });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().dirs.length).toBeGreaterThan(0);
  });

  it('patches featured products and exports CSV only with staff auth', async () => {
    const { app, admin, guest } = await boot();
    const created = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: admin,
      payload: { name: { en: 'Beer' }, priceMinor: 350 },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as number;
    const until = Date.now() + 86_400_000;
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/products/${id}`,
      headers: admin,
      payload: { featured: true, featuredRank: 1, featuredUntil: until },
    });
    expect(patched.statusCode).toBe(200);
    const row = app.ctx.db.prepare('SELECT featured, featured_rank, featured_until FROM products WHERE id = ?').get(id) as {
      featured: number;
      featured_rank: number;
      featured_until: number;
    };
    expect(row.featured).toBe(1);
    expect(row.featured_rank).toBe(1);
    expect(row.featured_until).toBe(until);

    const anon = await app.inject({ method: 'GET', url: '/api/products/export.csv' });
    expect(anon.statusCode).toBe(401);
    const asGuest = await app.inject({ method: 'GET', url: '/api/products/export.csv', headers: guest });
    expect(asGuest.statusCode).toBe(403);
    const csv = await app.inject({ method: 'GET', url: '/api/products/export.csv', headers: admin });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toMatch(/csv/);
    expect(csv.body).toMatch(/Beer/i);
  });

  it('clears the admin password and owner secret, and refuses while the host is running', async () => {
    const { app, dir } = await boot();
    const owner = app.ctx.db.prepare(`SELECT secret_hash FROM staff WHERE role = 'owner'`).get() as { secret_hash: string };
    expect(owner.secret_hash.length).toBeGreaterThan(0);
    await app.close();
    apps.pop();
    fs.writeFileSync(path.join(dir, 'host.lock'), String(process.pid));
    const running = resetAdminPassword(dir);
    expect(running.code).toBe(1);
    expect(running.message).toMatch(/tray/i);
    fs.rmSync(path.join(dir, 'host.lock'));
    const cleared = resetAdminPassword(dir);
    expect(cleared.code).toBe(0);
    const after = openDatabase(path.join(dir, 'hrvatko-jukebox.db'));
    expect(after.prepare(`SELECT value FROM settings WHERE key = 'admin_password_hash'`).get()).toBeUndefined();
    const secret = after.prepare(`SELECT secret_hash FROM staff WHERE role = 'owner'`).get() as { secret_hash: string };
    expect(secret.secret_hash).toBe('');
    after.close();
  });
});
