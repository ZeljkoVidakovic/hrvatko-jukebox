import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { startFakeRadio } from '../../../scripts/fake-radio-server.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(import.meta.dirname, 'fixtures/audio');

describe('internet radio', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];
  const servers: { close: () => Promise<void> }[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(servers.splice(0).map((server) => server.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('seeds the three sources and refetches without Radio Garden', async () => {
    const fake = await startFakeRadio();
    servers.push(fake);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-radio-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const listed = await app.inject({ method: 'GET', url: '/api/admin/radio/sources', headers: admin });
    expect(listed.json().sources.map((source: { name: string }) => source.name)).toEqual([
      'Radio Browser — Hrvatska',
      'Radio Browser — Top 500 world',
      'My stations',
    ]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/sources',
      headers: admin,
      payload: { name: 'Test M3U', type: 'm3u', config: { url: `${fake.url}/list.m3u` } },
    });
    const id = created.json().id as number;
    const fetched = await app.inject({ method: 'POST', url: `/api/admin/radio/sources/${id}/refetch`, headers: admin });
    expect(fetched.json().last_status).toBe('ok');
    expect(fetched.json().station_count).toBe(1);
    const found = await app.inject({ method: 'GET', url: '/api/admin/radio/stations?q=ceska', headers: admin });
    expect(found.json().stations[0].name).toBe('Češka');
    const stationId = found.json().stations[0].id as number;
    await app.inject({ method: 'PUT', url: `/api/admin/radio/favorites/${stationId}`, headers: admin });
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/radio/sources/${id}`,
      headers: admin,
      payload: { config: { url: `${fake.url}/empty.m3u` } },
    });
    await app.inject({ method: 'POST', url: `/api/admin/radio/sources/${id}/refetch`, headers: admin });
    const hidden = await app.inject({ method: 'GET', url: '/api/admin/radio/stations?q=ceska', headers: admin });
    expect(hidden.json().stations).toHaveLength(0);
    const kept = await app.inject({ method: 'GET', url: '/api/admin/radio/stations?favorites=1', headers: admin });
    expect(kept.json().stations.map((station: { name: string }) => station.name)).toContain('Češka');
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/radio/sources/${id}`,
      headers: admin,
      payload: { config: { url: `${fake.url}/boom` } },
    });
    const broken = await app.inject({ method: 'POST', url: `/api/admin/radio/sources/${id}/refetch`, headers: admin });
    expect(broken.json().last_status).toBe('error');
    const still = await app.inject({ method: 'GET', url: '/api/admin/radio/stations?favorites=1', headers: admin });
    expect(still.json().stations).toHaveLength(1);

    const browser = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/sources',
      headers: admin,
      payload: { name: 'Local browser', type: 'radio_browser', config: { baseUrl: fake.url, countrycode: 'HR', limit: 10 } },
    });
    const browsed = await app.inject({
      method: 'POST',
      url: `/api/admin/radio/sources/${browser.json().id}/refetch`,
      headers: admin,
    });
    expect(browsed.json().station_count).toBe(1);
    const hr = await app.inject({ method: 'GET', url: '/api/admin/radio/stations?country=HR', headers: admin });
    expect(hr.json().stations.some((station: { name: string }) => station.name === 'Otvoreni radio')).toBe(true);
  });

  it('pauses the queue for radio and resumes the same song', async () => {
    const fake = await startFakeRadio();
    servers.push(fake);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-radio-q-'));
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
    const trackId = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: guest })).json().tracks[0]
      .id as number;
    const added = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId } });
    const itemId = added.json().itemId as number;
    await app.inject({ method: 'POST', url: '/api/admin/player/seek', headers: admin, payload: { positionMs: 4000 } });
    const manual = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/stations',
      headers: admin,
      payload: { name: 'Otvoreni', streamUrl: `${fake.url}/stream`, tags: 'hr' },
    });
    const denied = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/play',
      headers: guest,
      payload: { stationId: manual.json().id },
    });
    expect(denied.statusCode).toBe(403);
    const playing = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/play',
      headers: admin,
      payload: { stationId: manual.json().id },
    });
    expect(playing.json().playerMode).toBe('radio');
    expect(playing.json().station.name).toBe('Otvoreni');
    const during = (await app.inject({ method: 'GET', url: '/api/queue', headers: guest })).json();
    expect(during.nowPlaying.id).toBe(itemId);
    expect(during.nowPlaying.track).toBeTruthy();
    const row = app.ctx.db.prepare('SELECT position_ms, status FROM queue_items WHERE id = ?').get(itemId) as {
      position_ms: number;
      status: string;
    };
    expect(row.status).toBe('playing');
    expect(row.position_ms).toBeGreaterThanOrEqual(4000);
    const second = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId } });
    expect(second.statusCode).toBe(409);
    const other = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=2', headers: guest })).json().tracks[1]
      .id as number;
    const queued = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId: other } });
    expect(queued.statusCode).toBe(201);
    const blocked = await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId } });
    expect(blocked.statusCode).toBe(409);
    app.ctx.radio.noteStreamError();
    app.ctx.radio.noteStreamError();
    app.ctx.radio.noteStreamError();
    app.ctx.radio.noteStreamError();
    app.ctx.radio.noteStreamError();
    expect(app.ctx.radio.offline).toBe(true);
    const back = await app.inject({ method: 'POST', url: '/api/admin/radio/stop', headers: admin });
    expect(back.json().playerMode).toBe('queue');
    const after = (await app.inject({ method: 'GET', url: '/api/queue', headers: guest })).json();
    expect(after.nowPlaying.id).toBe(itemId);
    expect(after.items).toHaveLength(1);
  });
});
