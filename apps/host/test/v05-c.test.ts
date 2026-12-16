import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

describe('0.5.0 batch C', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('registers a TV over websocket, pushes screen changes, and expires announcements', async () => {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-c-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('no port');

    const tvId = 'tv-test-1';
    const messages: { type: string; screen?: string; text?: string; until?: number; code?: string }[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('tv hello timed out')), 5000);
      ws.on('message', (data) => {
        const message = JSON.parse(String(data)) as (typeof messages)[number];
        messages.push(message);
        if (message.type === 'tv.hello') {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.once('open', () => {
        ws.send(JSON.stringify({ type: 'auth', role: 'tv', tvId, name: 'Bar left' }));
      });
      ws.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const hello = messages.find((message) => message.type === 'tv.hello');
    expect(hello?.code).toMatch(/^[A-Z0-9]{4}$/);

    const listed = await app.inject({ method: 'GET', url: '/api/admin/tvs', headers: admin });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().tvs).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: tvId, name: 'Bar left', online: true })]),
    );

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/admin/tvs/${tvId}`,
      headers: admin,
      payload: { screen: 'queue' },
    });
    expect(patched.statusCode).toBe(200);
    await waitFor(() => messages.some((message) => message.type === 'tv.screen' && message.screen === 'queue'), 'screen push');

    const announced = await app.inject({
      method: 'POST',
      url: `/api/admin/tvs/${tvId}/announce`,
      headers: admin,
      payload: { text: 'Last orders', durationS: 3 },
    });
    expect(announced.statusCode).toBe(200);
    await waitFor(() => messages.some((message) => message.type === 'tv.announce' && message.text === 'Last orders'), 'announce push');
    const until = messages.find((message) => message.type === 'tv.announce')?.until ?? 0;
    expect(until).toBeGreaterThan(Date.now());
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, until - Date.now() + 50)));
    const later = await app.inject({ method: 'GET', url: '/api/admin/tvs', headers: admin });
    expect(later.json().tvs[0].announce).toBeNull();
    ws.close();
  });
});

async function waitFor(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`timed out waiting for ${label}`);
}
