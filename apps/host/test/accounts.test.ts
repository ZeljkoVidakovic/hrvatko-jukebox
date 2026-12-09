import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

describe('guest accounts', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  it('signs up, logs in, rate-limits a bad PIN, and lets an admin reset it', async () => {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-acct-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const signup = await app.inject({
      method: 'POST',
      url: '/api/account/signup',
      payload: { joinToken: session.joinToken, username: 'Ivana', pin: '246810' },
    });
    expect(signup.statusCode).toBe(201);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/account/logout',
      headers: bearer(signup.json().userToken as string),
    });
    expect(logout.statusCode).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: '/api/account/login',
      payload: { username: 'ivana', pin: '246810' },
    });
    expect(again.statusCode).toBe(200);
    for (let n = 0; n < 5; n += 1) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/account/login',
        payload: { username: 'Ivana', pin: '111111' },
      });
      expect(bad.statusCode).toBe(401);
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/api/account/login',
      payload: { username: 'Ivana', pin: '246810' },
    });
    expect(locked.statusCode).toBe(429);
    const userId = signup.json().user.id as string;
    const reset = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${userId}/pin`,
      headers: bearer(session.adminToken),
      payload: { pin: '135790' },
    });
    expect(reset.statusCode).toBe(200);
    const history = await app.inject({
      method: 'GET',
      url: `/api/admin/users/${userId}/history`,
      headers: bearer(session.adminToken),
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().user.username).toBe('Ivana');
    const created = await app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: bearer(session.adminToken),
      payload: { displayName: 'Marko', role: 'waiter', secret: '2468' },
    });
    expect(created.statusCode).toBe(201);
  });
});
