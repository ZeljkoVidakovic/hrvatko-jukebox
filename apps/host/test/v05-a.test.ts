import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

describe('0.5.0 batch A', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  async function boot() {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-a-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const guest = bearer(session.userToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      headers: admin,
      payload: { path: library },
    });
    expect(created.statusCode).toBe(201);
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      const body = scan.json() as { running?: boolean; scanned?: number };
      if (!body.running && (body.scanned ?? 0) > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const tracks = (
      await app.inject({ method: 'GET', url: '/api/library/tracks?limit=10', headers: guest })
    ).json().tracks as { id: number }[];
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    return { app, admin, guest, tracks, session };
  }

  it('lets guests add songs in personal, party and bar, and respects the lock toggle', async () => {
    const { app, admin, guest, tracks } = await boot();
    for (const partyMode of ['personal', 'party', 'bar'] as const) {
      const mode = await app.inject({
        method: 'PATCH',
        url: '/api/admin/settings',
        headers: admin,
        payload: { partyMode, guestsCanQueue: true, allowDuplicates: true, perUserLimit: null },
      });
      expect(mode.statusCode).toBe(200);
      expect(mode.json().partyMode).toBe(partyMode);
      const added = await app.inject({
        method: 'POST',
        url: '/api/queue',
        headers: guest,
        payload: { trackId: tracks[0]!.id },
      });
      expect(added.statusCode, added.body).toBe(201);
    }
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { guestsCanQueue: false },
    });
    const locked = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error.code).toBe('GUESTS_CANNOT_ADD');
    const hello = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(hello.json().guestsCanQueue).toBe(false);
    expect(hello.json().partyMode).toBe('bar');
  });

  it('returns the live event limit and can apply a new limit now', async () => {
    const { app, admin } = await boot();
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: 2 },
    });
    const started = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: admin,
      payload: { name: 'Tonight', mode: 'jukebox' },
    });
    expect(started.statusCode).toBe(201);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: 9 },
    });
    const locked = await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin });
    expect(locked.json().perUserLimit).toBe(9);
    expect(locked.json().effectivePerUserLimit).toBe(2);
    expect(locked.json().limitLockedByEvent).toBe(true);
    const applied = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: 9, applyLimitToEvent: true },
    });
    expect(applied.json().effectivePerUserLimit).toBe(9);
  });

  it('rejects duplicate table labels across plans, deactivates removed tables, and saves twice', async () => {
    const { app, admin } = await boot();
    const plans = await app.inject({ method: 'GET', url: '/api/floor/plans', headers: admin });
    const list = plans.json().plans as { id: number; area: string; layout_rev: number }[];
    const indoor = list.find((plan) => plan.area === 'indoor')!;
    const outdoor = list.find((plan) => plan.area === 'outdoor')!;
    const piece = { seats: 4, shape: 'round' as const, x: 40, y: 40, w: 80, h: 80, rotation: 0 };
    const indoorSave = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${indoor.id}`,
      headers: admin,
      payload: { baseRev: indoor.layout_rev, zones: [], items: [], tables: [{ label: '2', ...piece }] },
    });
    expect(indoorSave.statusCode, indoorSave.body).toBe(200);
    const clash = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${outdoor.id}`,
      headers: admin,
      payload: { baseRev: outdoor.layout_rev, zones: [], items: [], tables: [{ label: '2', ...piece }] },
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.code).toBe('LABEL_TAKEN');
    const cleared = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${indoor.id}`,
      headers: admin,
      payload: { baseRev: indoorSave.json().rev, zones: [], items: [], tables: [] },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const listed = await app.inject({ method: 'GET', url: '/api/tables', headers: admin });
    expect((listed.json().tables as { label: string }[]).some((table) => table.label === '2')).toBe(false);
    expect(listed.json().nextLabel).toBe('1');
    const again = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${indoor.id}`,
      headers: admin,
      payload: { baseRev: cleared.json().rev, zones: [], items: [], tables: [{ label: '2', ...piece }] },
    });
    expect(again.statusCode, again.body).toBe(200);
    const twice = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${indoor.id}`,
      headers: admin,
      payload: {
        baseRev: again.json().rev,
        zones: [],
        items: [],
        tables: [{ id: again.json().tables[0].id, label: '2', ...piece }],
      },
    });
    expect(twice.statusCode, twice.body).toBe(200);
    const outdoorOk = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${outdoor.id}`,
      headers: admin,
      payload: { baseRev: outdoor.layout_rev, zones: [], items: [], tables: [{ label: '9', ...piece }] },
    });
    expect(outdoorOk.statusCode, outdoorOk.body).toBe(200);
  });

  it('prefills the public join link and defers restart in tests', async () => {
    const { app, admin } = await boot();
    const link = await app.inject({ method: 'GET', url: '/api/join-link' });
    expect(link.statusCode).toBe(200);
    expect(link.json().joinUrl).toMatch(/[?&]t=/);
    const restart = await app.inject({ method: 'POST', url: '/api/admin/restart', headers: admin, payload: {} });
    expect(restart.statusCode).toBe(200);
    expect(restart.json().deferred).toBe(true);
  });
});
