import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

const fakeMpv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/fake-mpv.ts');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

async function waitFor(run: () => Promise<boolean>, label: string): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if (await run()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out: ${label}`);
}

describe('queue and player', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  async function boot(durationMs: string) {
    process.env.HJ_DISABLE_PLAYER = '0';
    process.env.PLAYER_BIN = fakeMpv;
    process.env.FAKE_MPV_DURATION_MS = durationMs;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-queue-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    const session = await prepareHost(app);
    const headers = bearer(session.adminToken);
    const send: typeof app.inject = (opts) =>
      app.inject({ ...opts, headers: { ...headers, ...(opts.headers ?? {}) } });
    const created = await send({
      method: 'POST',
      url: '/api/admin/library/roots',
      payload: { path: library, label: 'Fixtures' },
    });
    expect(created.statusCode).toBe(201);
    await waitFor(async () => {
      const scan = await send({ method: 'GET', url: '/api/admin/library/scan' });
      const body = scan.json();
      return !body.running && body.scanned > 0;
    }, 'scan');
    const search = await send({ method: 'GET', url: '/api/library/tracks?limit=10' });
    const tracks = search.json().tracks as { id: number; title: string; relPath: string }[];
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    return { app, dir, tracks, library, send, session, headers };
  }

  it('plays added songs in order and advances when each one ends', async () => {
    const { tracks, send } = await boot('200');
    const first = await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[0]!.id } });
    const second = await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[1]!.id } });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);

    const queued = await send({ method: 'GET', url: '/api/queue' });
    const body = queued.json();
    expect(body.nowPlaying.track.id).toBe(tracks[0]!.id);
    expect(body.items.map((item: { track: { id: number } }) => item.track.id)).toContain(tracks[1]!.id);

    await waitFor(async () => {
      const next = await send({ method: 'GET', url: '/api/queue' });
      const view = next.json();
      return view.nowPlaying == null && view.items.length === 0 && view.playback.state === 'idle';
    }, 'both songs finished');
  });

  it('reorders waiting songs and resumes the playing song after a restart', async () => {
    const { app, dir, tracks, send, headers } = await boot('60000');
    await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[0]!.id } });
    await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[1]!.id } });
    await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[2]!.id } });
    const before = (await send({ method: 'GET', url: '/api/queue' })).json();
    const waiting = before.items as { id: number; track: { id: number } }[];
    const last = waiting[waiting.length - 1]!;
    const moved = await send({
      method: 'POST',
      url: `/api/admin/queue/${last.id}/move`,
      payload: { afterItemId: null },
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().queue.items[0].id).toBe(last.id);

    const seek = await send({
      method: 'POST',
      url: '/api/admin/player/seek',
      payload: { positionMs: 4000 },
    });
    expect(seek.statusCode).toBe(200);
    await app.close();
    apps.pop();

    process.env.FAKE_MPV_DURATION_MS = '60000';
    const again = await buildServer({ dataDir: dir, quiet: true });
    apps.push(again);
    const restored = (await again.inject({ method: 'GET', url: '/api/queue', headers })).json();
    expect(restored.nowPlaying.track.id).toBe(tracks[0]!.id);
    expect(restored.nowPlaying.status).toBe('playing');
    expect(restored.playback.positionMs).toBeGreaterThanOrEqual(4000);
  });

  it('skips a missing file and recovers after the player process is killed', async () => {
    const { tracks, library, send } = await boot('250');
    const doomed = tracks.find((track) => track.relPath.endsWith('.m4a')) ?? tracks[1]!;
    const keeper = tracks.find((track) => track.id !== doomed.id)!;
    await send({ method: 'POST', url: '/api/queue', payload: { trackId: keeper.id } });
    await send({ method: 'POST', url: '/api/queue', payload: { trackId: doomed.id } });
    await fs.rm(path.join(library, ...doomed.relPath.split('/')));
    await waitFor(async () => {
      const view = (await send({ method: 'GET', url: '/api/queue' })).json();
      return view.nowPlaying == null && view.items.length === 0;
    }, 'missing file skipped');
    const hidden = (await send({ method: 'GET', url: `/api/library/search?q=${encodeURIComponent(doomed.title)}` })).json();
    expect((hidden.tracks as { id: number }[]).some((track) => track.id === doomed.id)).toBe(false);

    const status = (await send({ method: 'GET', url: '/api/admin/player' })).json();
    expect(typeof status.pid).toBe('number');
    process.kill(status.pid as number, 'SIGKILL');
    await waitFor(async () => {
      const next = (await send({ method: 'GET', url: '/api/admin/player' })).json();
      return next.available === true && next.pid !== status.pid;
    }, 'player respawned');
  });

  it('broadcasts queue updates and accepts two adds at once', async () => {
    const { app, tracks, send, session } = await boot('60000');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const messages: { type: string }[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('websocket auth timed out')), 5000);
      ws.on('message', (data) => {
        const message = JSON.parse(String(data)) as { type: string };
        messages.push(message);
        if (message.type === 'state.snapshot') {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.once('open', () => {
        ws.send(JSON.stringify({ type: 'auth', adminToken: session.adminToken, userToken: session.userToken }));
      });
      ws.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const [a, b] = await Promise.all([
      send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[0]!.id } }),
      send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[1]!.id } }),
    ]);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    const view = (await send({ method: 'GET', url: '/api/queue' })).json();
    expect((view.nowPlaying ? 1 : 0) + view.items.length).toBe(2);
    await waitFor(async () => messages.some((message) => message.type === 'queue.updated'), 'websocket');
    ws.close();
  });
});
