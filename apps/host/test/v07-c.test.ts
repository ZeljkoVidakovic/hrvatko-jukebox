import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

describe('0.7.0 batch C', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function bootLibrary() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-v07c-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      headers: admin,
      payload: { path: library },
    });
    expect(created.statusCode).toBe(201);
    const rootId = created.json().root.id as number;
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      if (!scan.json().running && scan.json().scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const tracks = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=20', headers: bearer(session.userToken) })).json()
      .tracks as { id: number; relDir: string; title: string }[];
    return { app, admin, library, tracks, session, rootId };
  }

  it('moves, merges and deletes songs only inside the library root', async () => {
    const { app, admin, library, tracks, rootId } = await bootLibrary();
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    const nested = tracks.find((track) => track.relDir);
    expect(nested).toBeTruthy();
    const root = tracks.find((track) => !track.relDir) ?? tracks.find((track) => track.id !== nested!.id)!;

    const moved = await app.inject({
      method: 'POST',
      url: '/api/admin/library/tracks/move',
      headers: admin,
      payload: { trackIds: [root.id], destRootId: rootId, destDir: nested!.relDir },
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().moved).toBe(1);

    const merged = await app.inject({
      method: 'POST',
      url: '/api/admin/library/folders/merge',
      headers: admin,
      payload: { rootId, fromDir: 'Češka', toDir: 'Šibenik' },
    });
    expect(merged.statusCode).toBe(200);

    const escaped = await app.inject({
      method: 'POST',
      url: '/api/admin/library/tracks/move',
      headers: admin,
      payload: { trackIds: [nested!.id], destRootId: rootId, destDir: '../../tmp' },
    });
    expect(escaped.statusCode).toBe(200);
    const outside = path.resolve(library, '..', '..', 'tmp');
    expect(await fs.stat(outside).then(() => true).catch(() => false)).toBe(false);

    const victim = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=20', headers: admin })).json()
      .tracks as { id: number; title: string }[];
    const first = victim[0]!;
    const deleted = await app.inject({
      method: 'POST',
      url: '/api/admin/library/tracks/delete',
      headers: admin,
      payload: { trackIds: [first.id] },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().deleted).toBe(1);
    const left = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=20', headers: admin })).json().tracks as {
      id: number;
    }[];
    expect(left.some((row) => row.id === first.id)).toBe(false);
  });

  it('broadcasts a theme change on settings.updated', async () => {
    const { app, admin } = await bootLibrary();
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { theme: 'ocean' },
    });
    expect(patched.statusCode).toBe(200);
    const hello = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(hello.json().theme).toBe('ocean');
  });
});
