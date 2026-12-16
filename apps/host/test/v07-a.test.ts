import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isJukeboxHost } from '../src/util/ip.js';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

describe('0.7.0 batch A', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-v07a-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    return app;
  }

  it('treats loopback, hostnames and own LAN IPs as the jukebox PC', () => {
    expect(isJukeboxHost('127.0.0.1', 'example.test')).toBe(true);
    expect(isJukeboxHost('10.4.4.4', 'hrvatkojukebox')).toBe(true);
    expect(isJukeboxHost('10.4.4.4', 'hrvatkojukebox.local:8787')).toBe(true);
    expect(isJukeboxHost('10.9.9.9', 'phone.lan', ['10.9.9.9'])).toBe(true);
    expect(isJukeboxHost('10.4.4.4', '192.168.1.20')).toBe(false);
  });

  it('signs in the admin with username and password from the LAN', async () => {
    const app = await boot();
    const session = await prepareHost(app);
    const hello = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(hello.json().onHost).toBe(true);
    expect(hello.json().pcUrl).toContain('hrvatkojukebox');
    expect(hello.json().mdnsUrl).toContain('hrvatkojukebox.local');
    expect(hello.json().adminUsername).toBe('admin');
    expect(hello.json().trustThisPc).toBe(true);
    expect(hello.json().requireQrToJoin).toBe(false);

    const phone = await app.inject({
      method: 'GET',
      url: '/api/hello',
      remoteAddress: '10.4.4.4',
      headers: { host: '10.4.4.4:80' },
    });
    expect(phone.json().onHost).toBe(false);

    const lan = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      remoteAddress: '10.4.4.4',
      headers: { host: '10.4.4.4:80' },
      payload: { username: 'admin', password: 'correct-horse' },
    });
    expect(lan.statusCode).toBe(200);
    expect(lan.json().adminToken).toBeTruthy();

    const bad = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { username: 'admin', password: 'nope' },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.message).toBe('Admin login: wrong username or password');

    const guest = await app.inject({
      method: 'POST',
      url: '/api/account/login',
      payload: { username: 'Ana', pin: '000000' },
    });
    expect(guest.json().error.message).toBe('Guest login: wrong username or PIN');

    const invite = await app.inject({ method: 'GET', url: '/api/invite', headers: bearer(session.adminToken) });
    expect(invite.statusCode).toBe(200);
    expect(invite.json().pcUrl).toContain('hrvatkojukebox');
    expect(invite.json().svg).toContain('<svg');
  });

  it('lets guests sign up without a QR when joins are open', async () => {
    const app = await boot();
    await prepareHost(app);
    const open = await app.inject({
      method: 'POST',
      url: '/api/account/signup',
      remoteAddress: '10.4.4.4',
      headers: { host: '10.4.4.4:80' },
      payload: { username: 'Ivana', pin: '246810' },
    });
    expect(open.statusCode).toBe(201);

    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer((await app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: 'correct-horse' } })).json().adminToken),
      payload: { requireQrToJoin: true },
    });
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/account/signup',
      remoteAddress: '10.8.8.8',
      headers: { host: '10.8.8.8:80' },
      payload: { username: 'Petar', pin: '246810' },
    });
    expect(blocked.statusCode).toBe(403);
  });

  it('exchanges a loopback one-time code for an admin session', async () => {
    const app = await boot();
    await prepareHost(app);
    const remote = await app.inject({
      method: 'GET',
      url: '/api/admin/local-open',
      remoteAddress: '10.4.4.4',
      headers: { host: '10.4.4.4:80' },
    });
    expect(remote.statusCode).toBe(403);

    const minted = await app.inject({ method: 'GET', url: '/api/admin/local-open' });
    expect(minted.statusCode).toBe(200);
    expect(minted.json().url).toMatch(/\/host\?auto=/);
    const code = minted.json().code as string;
    const used = await app.inject({ method: 'POST', url: '/api/admin/auto-login', payload: { code } });
    expect(used.statusCode).toBe(200);
    expect(used.json().adminToken).toBeTruthy();
    const again = await app.inject({ method: 'POST', url: '/api/admin/auto-login', payload: { code } });
    expect(again.statusCode).toBe(401);

    const trusted = await app.inject({ method: 'GET', url: '/api/admin/local-session' });
    expect(trusted.statusCode).toBe(200);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(trusted.json().adminToken),
      payload: { trustThisPc: false },
    });
    const denied = await app.inject({ method: 'GET', url: '/api/admin/local-session' });
    expect(denied.statusCode).toBe(401);
  });
});
