import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

describe('auth', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-auth-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    return app;
  }

  it('sets the password only from localhost and locks out repeated guesses', async () => {
    const app = await boot();
    const remote = await app.inject({
      method: 'POST',
      url: '/api/setup',
      payload: { password: 'correct-horse' },
      remoteAddress: '10.9.9.9',
    });
    expect(remote.statusCode).toBe(403);

    const session = await prepareHost(app, 'Ana');
    const again = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Ana' },
    });
    expect(again.statusCode).toBe(201);
    expect(again.json().user.nickname).toBe('Ana (2)');

    const hash = app.ctx.db.prepare(`SELECT value FROM settings WHERE key = 'admin_password_hash'`).get() as {
      value: string;
    };
    expect(hash.value.includes(session.adminToken)).toBe(false);
    expect(JSON.parse(hash.value) as string).toMatch(/^scrypt\$/);
    const stored = app.ctx.db.prepare('SELECT token_hash FROM admin_sessions').get() as { token_hash: string };
    expect(stored.token_hash).not.toBe(session.adminToken);

    for (let i = 0; i < 5; i += 1) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: 'nope' },
        remoteAddress: '10.2.2.2',
      });
      expect(bad.statusCode).toBe(401);
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { password: 'correct-horse' },
      remoteAddress: '10.2.2.2',
    });
    expect(locked.statusCode).toBe(429);
  });

  it('rejects guests and anonymous callers on every admin route', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const adminRoutes = app.routeTable.filter((route) => route.auth === 'admin');
    expect(adminRoutes.length).toBeGreaterThan(5);
    for (const route of adminRoutes) {
      const url = route.url.replace(/:([A-Za-z]+)/g, '1');
      const anonymous = await app.inject({ method: route.method as 'GET', url, payload: {} });
      expect(anonymous.statusCode, `${route.method} ${route.url} anonymous`).toBe(401);
      const guest = await app.inject({
        method: route.method as 'GET',
        url,
        payload: {},
        headers: bearer(session.userToken),
      });
      expect(guest.statusCode, `${route.method} ${route.url} guest`).toBe(403);
    }

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/admin/queue/1',
      headers: bearer(session.adminToken),
    });
    expect(removed.statusCode).not.toBe(401);
    expect(removed.statusCode).not.toBe(403);
  });
});
