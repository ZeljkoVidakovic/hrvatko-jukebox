import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { toFtsQuery } from '../src/services/library.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

async function waitForScan(
  app: Awaited<ReturnType<typeof buildServer>>,
  headers: { authorization: string },
) {
  let sawRunning = false;
  for (let i = 0; i < 80; i += 1) {
    const res = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers });
    const body = res.json();
    if (body.running) sawRunning = true;
    if (body.error) throw new Error(body.error);
    if (!body.running && (sawRunning || body.scanned > 0)) return body;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('scan did not finish');
}

describe('library', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('builds prefix queries without FTS operators', () => {
    expect(toFtsQuery('  cesaric  ')).toBe('cesaric*');
    expect(toFtsQuery('')).toBeNull();
    expect(toFtsQuery('ars* AND (drop)')).toBe('ars* drop*');
    expect(toFtsQuery('zzzz-no-such-track')).toBe('zzzz* no* such* track*');
  });

  it('scans mixed files, searches without diacritics, and browses folders', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-lib-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);

    const denied = await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      payload: { path: fixtures },
      remoteAddress: '10.1.1.8',
    });
    expect(denied.statusCode).toBe(401);
    const session = await prepareHost(app);
    const headers = bearer(session.adminToken);
    const guestDenied = await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      payload: { path: fixtures },
      headers: bearer(session.userToken),
      remoteAddress: '10.1.1.8',
    });
    expect(guestDenied.statusCode).toBe(403);

    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/library/roots',
      payload: { path: fixtures, label: 'Party music' },
      headers,
    });
    expect(created.statusCode).toBe(201);
    const rootId = created.json().root.id as number;
    const first = await waitForScan(app, headers);
    expect(first.added).toBeGreaterThanOrEqual(3);

    const search = await app.inject({ method: 'GET', url: '/api/library/search?q=cesaric', headers });
    expect(search.statusCode).toBe(200);
    const found = search.json().tracks as { title: string; artist: string; artHash: string | null; relDir: string }[];
    expect(found.some((track) => track.title.includes('Cesarić') || track.relDir.includes('Češka'))).toBe(true);

    const folders = await app.inject({
      method: 'GET',
      url: `/api/library/folders?rootId=${rootId}&dir=`,
      headers,
    });
    const names = (folders.json().subfolders as { name: string }[]).map((folder) => folder.name);
    expect(names).toContain('Češka');
    expect(names).toContain('Šibenik');

    const nested = await app.inject({
      method: 'GET',
      url: `/api/library/folders?rootId=${rootId}&dir=${encodeURIComponent('Češka')}`,
      headers,
    });
    const nestedTracks = nested.json().tracks as { title: string; artHash: string | null }[];
    expect(nestedTracks.length).toBe(1);
    expect(nestedTracks[0]?.artHash).toBeTruthy();
    const art = await app.inject({ method: 'GET', url: `/api/art/${nestedTracks[0]?.artHash}` });
    expect(art.statusCode).toBe(200);
    expect(String(art.headers['content-type'])).toMatch(/^image\//);

    const artists = await app.inject({ method: 'GET', url: '/api/library/artists', headers });
    expect(JSON.stringify(artists.json())).toContain('Dedić');

    const mp3 = path.join(fixtures, 'Češka', 'Cesarić - Cesarica.mp3');
    const stat = await fs.stat(mp3);
    const later = new Date(stat.mtimeMs + 4000);
    await fs.utimes(mp3, later, later);
    const rescan = await app.inject({
      method: 'POST',
      url: '/api/admin/library/rescan',
      payload: { rootId },
      headers,
    });
    expect(rescan.statusCode).toBe(202);
    const second = await waitForScan(app, headers);
    expect(second.updated).toBeGreaterThanOrEqual(1);

    const flac = path.join(fixtures, 'Šibenik', 'đak.flac');
    await fs.rename(flac, `${flac}.away`);
    try {
      await app.inject({ method: 'POST', url: '/api/admin/library/rescan', payload: { rootId }, headers });
      await waitForScan(app, headers);
      const missingSearch = await app.inject({
        method: 'GET',
        url: '/api/library/search?q=sibenik',
        headers,
      });
      const titles = (missingSearch.json().tracks as { title: string; relPath: string }[]).map(
        (track) => track.relPath,
      );
      expect(titles.some((rel) => rel.includes('đak'))).toBe(false);
    } finally {
      await fs.rename(`${flac}.away`, flac);
    }
  });
});
