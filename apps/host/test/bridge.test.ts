import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(import.meta.dirname, 'fixtures/audio');

describe('output bridge', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('returns the slot when the bridge starts the song, and revokes the previous phone', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-bridge-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app, 'Ana');
    const admin = bearer(session.adminToken);
    const guest = bearer(session.userToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } });
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      if (!scan.json().running && scan.json().scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'party', perUserLimit: 1 },
    });
    const first = await app.inject({
      method: 'POST',
      url: '/api/admin/bridge/claim',
      headers: admin,
      payload: { deviceName: "Ana's phone", platform: 'android-native' },
    });
    expect(first.statusCode).toBe(200);
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/admin/bridge/claim',
      headers: admin,
      payload: { deviceName: 'laptop' },
    });
    expect(blocked.statusCode).toBe(409);

    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const phone = new WebSocket(`ws://127.0.0.1:${address.port}/ws/bridge`);
    const phoneMessages: { type: string }[] = [];
    await opened(phone);
    phone.on('message', (data) => phoneMessages.push(JSON.parse(String(data)) as { type: string }));
    phone.send(JSON.stringify({ type: 'auth', bridgeToken: first.json().bridgeToken }));
    await wait(() => app.ctx.bridge.status === 'active');

    const moved = await app.inject({
      method: 'POST',
      url: '/api/admin/bridge/claim',
      headers: admin,
      payload: { deviceName: 'laptop', force: true, platform: 'browser' },
    });
    expect(moved.statusCode).toBe(200);
    await wait(() => phoneMessages.some((message) => message.type === 'revoked'));

    const laptopMessages: { type: string; itemId?: number; url?: string }[] = [];
    const laptop = new WebSocket(`ws://127.0.0.1:${address.port}/ws/bridge`);
    await opened(laptop);
    laptop.on('message', (data) => laptopMessages.push(JSON.parse(String(data)) as { type: string; itemId?: number }));
    laptop.send(JSON.stringify({ type: 'auth', bridgeToken: moved.json().bridgeToken }));
    await wait(() => app.ctx.bridge.status === 'active');
    laptop.send(JSON.stringify({ type: 'hello', deviceName: 'laptop', platform: 'browser', capabilities: { codecs: ['mp3'] } }));

    const trackId = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: guest })).json().tracks[0]
      .id as number;
    const added = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId } });
    expect(added.statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: guest })).json().quota.used).toBe(1);
    await wait(() => laptopMessages.some((message) => message.type === 'load'));
    const itemId = added.json().itemId as number;
    laptop.send(JSON.stringify({ type: 'started', itemId, atMs: Date.now() }));
    await wait(async () => (await app.inject({ method: 'GET', url: '/api/me', headers: guest })).json().quota.used === 0);
    laptop.send(JSON.stringify({ type: 'ended', itemId, atMs: Date.now() }));
    await wait(async () => {
      const view = (await app.inject({ method: 'GET', url: '/api/queue', headers: guest })).json();
      return view.nowPlaying == null && view.items.length === 0;
    });

    app.ctx.settings.set('bridge_lost_timeout_s', 1);
    app.ctx.settings.set('on_bridge_lost', 'pause');
    app.ctx.bridge.sweep(Date.now() + 16_000);
    expect(app.ctx.bridge.status).toBe('unreachable');
    app.ctx.bridge.sweep(Date.now() + 20_000);
    expect(app.ctx.bridge.view().status).toBe('unreachable');
    phone.close();
    laptop.close();
  });

  it('reconciles buffered started and ended events on reconnect', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-bridge-buf-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app, 'Ana');
    const admin = bearer(session.adminToken);
    const guest = bearer(session.userToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } });
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      if (!scan.json().running && scan.json().scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'party', perUserLimit: 1 },
    });
    await app.inject({
      method: 'POST',
      url: '/api/admin/bridge/claim',
      headers: admin,
      payload: { deviceName: 'phone' },
    });
    const trackId = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: guest })).json().tracks[0]
      .id as number;
    const added = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId } });
    expect(added.statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: guest })).json().quota.used).toBe(1);
    const itemId = added.json().itemId as number;
    app.ctx.bridge.handle({
      type: 'hello',
      deviceName: 'phone',
      platform: 'android-native',
      capabilities: { codecs: ['mp3'] },
      buffered: [
        { type: 'started', itemId, atMs: Date.now() - 1000 },
        { type: 'ended', itemId, atMs: Date.now() },
      ],
    });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: guest })).json().quota.used).toBe(0);
    const view = (await app.inject({ method: 'GET', url: '/api/queue', headers: guest })).json();
    expect(view.nowPlaying).toBeNull();
    expect(view.items).toHaveLength(0);
  });
});

function opened(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
}

async function wait(run: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (await run()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('timed out');
}
