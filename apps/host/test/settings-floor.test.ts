import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

describe('settings and floor plan', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  it('saves settings and a floor plan the guest can see', async () => {
    process.env.HJ_DISABLE_PLAYER = '1';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-set-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const saved = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: bearer(session.adminToken),
      payload: {
        venueName: 'Kod Željka',
        explicitFilter: true,
        guestsCanQueue: true,
        listenPort: 8787,
        currency: 'eur',
        defaultLocale: 'hr',
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().explicitFilter).toBe(true);
    expect(saved.json().venueName).toBe('Kod Željka');
    expect(saved.json().restartRequired).toBe(true);
    const restart = await app.inject({
      method: 'POST',
      url: '/api/admin/restart',
      headers: bearer(session.adminToken),
      payload: {},
    });
    expect(restart.statusCode).toBe(200);
    expect(restart.json().deferred).toBe(true);
    const plans = await app.inject({ method: 'GET', url: '/api/floor/plans', headers: bearer(session.adminToken) });
    expect(plans.statusCode).toBe(200);
    const indoor = (plans.json().plans as { id: number; area: string; layout_rev: number }[]).find((plan) => plan.area === 'indoor');
    expect(indoor).toBeTruthy();
    const layout = await app.inject({
      method: 'PUT',
      url: `/api/floor/plans/${indoor!.id}`,
      headers: bearer(session.adminToken),
      payload: {
        baseRev: indoor!.layout_rev,
        zones: [],
        tables: [{ label: '12', seats: 4, shape: 'round', x: 40, y: 40, w: 80, h: 80, rotation: 0 }],
        items: [{ kind: 'plant', label: 'ficus', x: 200, y: 40, w: 40, h: 40, rotation: 15 }],
      },
    });
    expect(layout.statusCode, layout.body).toBe(200);
    const view = await app.inject({ method: 'GET', url: '/api/floor/view', headers: bearer(session.userToken) });
    expect(view.statusCode).toBe(200);
    const seen = (view.json().plans as { area: string; tables: { label: string }[]; items: { kind: string }[] }[]).find(
      (plan) => plan.area === 'indoor',
    );
    expect(seen?.tables.some((table) => table.label === '12')).toBe(true);
    expect(seen?.items.some((item) => item.kind === 'plant')).toBe(true);
    const menu = await app.inject({ method: 'GET', url: '/api/tv?screen=menu' });
    expect(menu.statusCode).toBe(200);
    expect(menu.json().show.products).toBe(true);
    expect(menu.json().show.queue).toBe(false);
    expect(menu.json().screens.map((item: { id: string }) => item.id)).toEqual([
      'queue',
      'menu',
      'sponsors',
      'mixed',
      'names',
    ]);
  });
});
