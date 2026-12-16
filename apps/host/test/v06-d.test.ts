import { crc32, deflateRawSync } from 'node:zlib';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import {
  STREAMING_SITES_MESSAGE,
  collectAudioLinks,
  folderNameFromUrl,
  isStreamingSite,
  rewritePublicShare,
} from '../src/services/import-link.js';
import { extractZip, ZipSlipError } from '../src/services/zip-extract.js';
import { startFakeRadio } from '../../../scripts/fake-radio-server.js';
import { bearer, prepareHost } from './session.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fakeMpv = path.join(repoRoot, 'scripts/fake-mpv.ts');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');
const sample = path.join(fixtures, 'plain.m4a');

async function waitFor(run: () => Promise<boolean>, label: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (await run()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out: ${label}`);
}

function zipEntries(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const loc = Buffer.concat([local, name, compressed]);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(entry.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([cen, name]));
    locals.push(loc);
    offset += loc.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function serveImportFiles(files: Record<string, { body: Buffer; type: string }>): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const key = req.url?.split('?')[0] ?? '';
      const file = files[key];
      if (!file) {
        res.statusCode = 404;
        res.end('no');
        return;
      }
      res.setHeader('content-type', file.type);
      res.end(file.body);
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe('0.6.0 batch D', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];
  const servers: { close: () => Promise<void> | void }[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fsPromises.rm(dir, { recursive: true, force: true })));
    await Promise.all(servers.splice(0).map((server) => server.close()));
    process.env.HJ_DISABLE_PLAYER = '1';
    delete process.env.PLAYER_BIN;
    delete process.env.FAKE_MPV_DURATION_MS;
  });

  async function boot(player = false) {
    process.env.HJ_DISABLE_PLAYER = player ? '0' : '1';
    if (player) {
      process.env.PLAYER_BIN = fakeMpv;
      process.env.FAKE_MPV_DURATION_MS = '20000';
    }
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-v06d-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const library = path.join(dir, 'music');
    await fsPromises.mkdir(library);
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } }))
        .statusCode,
    ).toBe(201);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { importAllowNas: true },
    });
    return { app, admin, guest: bearer(session.userToken), library, session };
  }

  async function waitJob(app: Awaited<ReturnType<typeof buildServer>>, admin: { authorization: string }, id: string) {
    let body: { status: string; downloaded: number; skipped: number; failed: number; folder: string; summary: string | null } =
      {
        status: 'running',
        downloaded: 0,
        skipped: 0,
        failed: 0,
        folder: '',
        summary: null,
      };
    await waitFor(async () => {
      const res = await app.inject({ method: 'GET', url: `/api/admin/library/import/${id}`, headers: admin });
      body = res.json();
      return body.status !== 'running';
    }, `import ${id}`);
    return body;
  }

  it('classifies streaming sites, cloud rewrites, folder names and HTML audio links', () => {
    expect(isStreamingSite(new URL('https://www.youtube.com/watch?v=abc'))).toBe(true);
    expect(isStreamingSite(new URL('https://open.spotify.com/track/1'))).toBe(true);
    expect(isStreamingSite(new URL('https://files.example/a.mp3'))).toBe(false);
    expect(rewritePublicShare(new URL('https://drive.google.com/file/d/FILEID/view')).toString()).toContain(
      'export=download',
    );
    expect(rewritePublicShare(new URL('https://www.dropbox.com/s/x/a.mp3')).searchParams.get('dl')).toBe('1');
    expect(folderNameFromUrl(new URL('https://cdn.example/party-2026/hits.mp3'))).toBe('hits');
    expect(collectAudioLinks('<a href="/a.mp3">x</a><audio src="https://cdn.example/b.flac"></audio><a href="https://other/c.mp3">no</a>', new URL('https://cdn.example/list'))).toEqual([
      'https://cdn.example/a.mp3',
      'https://cdn.example/b.flac',
    ]);
  });

  it('blocks zip-slip paths', () => {
    const audio = fs.readFileSync(sample);
    const zip = zipEntries([{ name: '../escape.m4a', data: audio }]);
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-zip-'));
    dirs.push(dest);
    expect(() => extractZip(zip, dest)).toThrow(ZipSlipError);
  });

  it('refuses YouTube and private URLs, then imports a direct file, a listing and a zip', async () => {
    const { app, admin, library } = await boot();
    const youtube = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    expect(youtube.statusCode).toBe(400);
    expect(youtube.json().error.message).toBe(STREAMING_SITES_MESSAGE);

    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { importAllowNas: false },
    });
    const lan = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: 'http://192.168.1.20/party.mp3' },
    });
    expect(lan.statusCode).toBe(400);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { importAllowNas: true },
    });

    const audio = fs.readFileSync(sample);
    const zip = zipEntries([
      { name: 'keep.m4a', data: audio },
      { name: 'readme.txt', data: Buffer.from('nope') },
    ]);
    const httpServer = await serveImportFiles({
      '/song.m4a': { body: audio, type: 'audio/mp4' },
      '/list.html': { body: Buffer.from('<html><a href="/song.m4a">hit</a></html>'), type: 'text/html' },
      '/pack.zip': { body: zip, type: 'application/zip' },
    });
    servers.push(httpServer);

    const direct = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: `${httpServer.url}/song.m4a`, folderName: 'Party 2026' },
    });
    expect(direct.statusCode).toBe(202);
    const done = await waitJob(app, admin, direct.json().id);
    expect(done.status).toBe('done');
    expect(done.downloaded).toBe(1);
    expect(done.summary).toBe('Imported 1 songs into Party 2026');
    expect(fs.existsSync(path.join(library, 'Party 2026'))).toBe(true);

    const again = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: `${httpServer.url}/song.m4a`, folderName: 'Dupes' },
    });
    const skipped = await waitJob(app, admin, again.json().id);
    expect(skipped.downloaded).toBe(0);
    expect(skipped.skipped).toBeGreaterThanOrEqual(1);

    const listing = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: `${httpServer.url}/list.html`, folderName: 'FromPage' },
    });
    const listed = await waitJob(app, admin, listing.json().id);
    expect(listed.skipped + listed.downloaded).toBeGreaterThanOrEqual(1);

    const packed = await app.inject({
      method: 'POST',
      url: '/api/admin/library/import',
      headers: admin,
      payload: { url: `${httpServer.url}/pack.zip`, folderName: 'Zipped' },
    });
    const zipJob = await waitJob(app, admin, packed.json().id);
    expect(zipJob.downloaded + zipJob.skipped).toBeGreaterThanOrEqual(1);
    const search = await app.inject({ method: 'GET', url: '/api/library/search?q=plain', headers: admin });
    expect(search.json().total).toBeGreaterThanOrEqual(1);
  });

  it('plays radio with a valid mpv loadfile, fills an empty queue from a favourite, and stops when a guest adds a song', async () => {
    const fake = await startFakeRadio();
    servers.push(fake);
    const { app, admin, guest } = await boot(true);
    const library = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');
    await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } });
    await waitFor(async () => {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      return !scan.json().running && (scan.json().scanned ?? 0) > 0;
    }, 'scan');
    const manual = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/stations',
      headers: admin,
      payload: { name: 'Otvoreni', streamUrl: `${fake.url}/stream` },
    });
    const stationId = manual.json().id as number;
    await app.inject({ method: 'PUT', url: `/api/admin/radio/favorites/${stationId}`, headers: admin });
    const playing = await app.inject({
      method: 'POST',
      url: '/api/admin/radio/play',
      headers: admin,
      payload: { stationId },
    });
    expect(playing.json().playerMode).toBe('radio');
    await waitFor(async () => Boolean(app.ctx.player.lastReplaceLoadfile), 'radio loadfile');
    expect(app.ctx.player.lastReplaceLoadfile).toEqual([
      'loadfile',
      `${fake.url}/stream`,
      'replace',
      -1,
      'start=0',
    ]);
    await app.inject({ method: 'POST', url: '/api/admin/radio/stop', headers: admin });
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { autoplayWhenEmpty: 'radio' },
    });
    expect(app.ctx.queue.maybeAutoplay()).toBeNull();
    await waitFor(async () => app.ctx.settings.get('player_mode') === 'radio', 'autoplay radio');
    const tracks = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: guest })).json()
      .tracks as { id: number }[];
    const added = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[0].id },
    });
    expect(added.statusCode).toBe(201);
    await waitFor(async () => app.ctx.settings.get('player_mode') === 'queue', 'radio stopped');
    const tv = await app.inject({ method: 'GET', url: '/api/tv' });
    expect(tv.statusCode).toBe(200);
  });
});
