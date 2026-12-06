import { X509Certificate } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { certificateCovers, ensureCertificate, generateCertificate } from '../src/https-cert.js';
import { WEEK_MS, weeklyRefetchDue } from '../src/services/radio-schedule.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

describe('phase 11 polish', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-polish-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    const session = await prepareHost(app);
    const headers = bearer(session.adminToken);
    const send: typeof app.inject = (opts) => app.inject({ ...opts, headers: { ...headers, ...(opts.headers ?? {}) } });
    const created = await send({
      method: 'POST',
      url: '/api/admin/library/roots',
      payload: { path: library, label: 'Fixtures' },
    });
    expect(created.statusCode).toBe(201);
    for (let i = 0; i < 40; i += 1) {
      const scan = await send({ method: 'GET', url: '/api/admin/library/scan' });
      const body = scan.json();
      if (!body.running && body.scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const search = await send({ method: 'GET', url: '/api/library/tracks?limit=10' });
    const tracks = search.json().tracks as { id: number }[];
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    return { app, send, tracks };
  }

  it('flags shuffle autoplay items and drops them when a person adds a song', async () => {
    const { app, send, tracks } = await boot();
    const saved = await send({
      method: 'PATCH',
      url: '/api/admin/settings',
      payload: { autoplayWhenEmpty: 'shuffle_library' },
    });
    expect(saved.statusCode).toBe(200);
    const id = app.ctx.queue.maybeAutoplay();
    expect(id).toEqual(expect.any(Number));
    await app.ctx.player.playItem(id ?? 0);
    const before = await send({ method: 'GET', url: '/api/queue' });
    expect(before.json().nowPlaying.auto).toBe(true);
    expect(before.json().nowPlaying.addedByAdmin).toBe(true);

    const human = tracks.find((track) => track.id !== before.json().nowPlaying.track.id) ?? tracks[0]!;
    const added = await send({ method: 'POST', url: '/api/queue', payload: { trackId: human.id } });
    expect(added.statusCode).toBe(201);
    const after = await send({ method: 'GET', url: '/api/queue' });
    expect(after.json().nowPlaying.track.id).toBe(human.id);
    expect(after.json().nowPlaying.auto).toBe(false);
    expect(after.json().items.every((item: { auto: boolean }) => item.auto === false)).toBe(true);
  });

  it('plays the previous track from play_history', async () => {
    const { send, tracks } = await boot();
    expect((await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[0]!.id } })).statusCode).toBe(201);
    expect((await send({ method: 'POST', url: '/api/queue', payload: { trackId: tracks[1]!.id } })).statusCode).toBe(201);
    const skipped = await send({ method: 'POST', url: '/api/admin/player/next', payload: {} });
    expect(skipped.json().queue.nowPlaying.track.id).toBe(tracks[1]!.id);
    const back = await send({ method: 'POST', url: '/api/admin/player/previous', payload: {} });
    expect(back.statusCode).toBe(200);
    expect(back.json().queue.nowPlaying.track.id).toBe(tracks[0]!.id);
    expect(back.json().queue.items.some((item: { track: { id: number } }) => item.track.id === tracks[1]!.id)).toBe(true);
  });

  it('decides weekly radio refetch without calling Radio Browser', () => {
    expect(weeklyRefetchDue({ enabled: false, lastCheckedAt: null, now: WEEK_MS })).toBe(false);
    expect(weeklyRefetchDue({ enabled: true, lastCheckedAt: null, now: 0 })).toBe(true);
    expect(weeklyRefetchDue({ enabled: true, lastCheckedAt: 1_000, now: 1_000 + WEEK_MS - 1 })).toBe(false);
    expect(weeklyRefetchDue({ enabled: true, lastCheckedAt: 1_000, now: 1_000 + WEEK_MS })).toBe(true);
  });

  it('builds a LAN certificate only when asked and leaves the test server on HTTP', async () => {
    const { app } = await boot();
    app.ctx.settings.set('https_enabled', true);
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);

    const hosts = ['localhost', '127.0.0.1', '192.168.4.20'];
    const first = await generateCertificate(hosts);
    tls.createSecureContext({ key: first.key, cert: first.cert });
    const parsed = new X509Certificate(first.cert);
    expect(parsed.subjectAltName).toContain('DNS:localhost');
    expect(parsed.subjectAltName).toContain('IP Address:192.168.4.20');
    expect(certificateCovers(first.cert, hosts)).toBe(true);
    expect(certificateCovers(first.cert, [...hosts, '10.1.1.1'])).toBe(false);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-cert-'));
    dirs.push(dir);
    const saved = await ensureCertificate(dir, hosts);
    const again = await ensureCertificate(dir, hosts);
    expect(again.cert).toBe(saved.cert);
  });
});
