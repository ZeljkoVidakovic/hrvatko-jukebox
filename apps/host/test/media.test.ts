import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { assertFreeDisk, sanitiseFileName, sanitiseName } from '../src/services/names.js';
import { bearer, prepareHost } from './session.js';

const fixtures = path.resolve(import.meta.dirname, 'fixtures/audio');

function ffmpegOnPath(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('streaming and uploads', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('advances the queue on a timer when everyone listens on their own device', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-clients-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } });
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      if (!scan.json().running && scan.json().scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await app.inject({
      method: 'PUT',
      url: '/api/admin/output-mode',
      headers: admin,
      payload: { mode: 'clients' },
    });
    const tracks = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=2', headers: admin })).json()
      .tracks as { id: number }[];
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[1]!.id } });
    let idle = false;
    for (let i = 0; i < 40; i += 1) {
      const view = (await app.inject({ method: 'GET', url: '/api/queue', headers: admin })).json();
      if (view.nowPlaying == null && view.items.length === 0) {
        idle = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(idle).toBe(true);
  });

  it('sanitises folder names', () => {
    expect(sanitiseName('Češka', 40)).toBe('Češka');
    expect(sanitiseName('CON', 40)).toBe('CON_');
    expect(sanitiseFileName('../../etc/passwd.mp3')).not.toContain('/');
    expect(sanitiseFileName('../../etc/passwd.mp3')).toMatch(/\.mp3$/);
    expect(() => assertFreeDisk(10)).toThrow(/DISK_SPACE/);
  });

  it('serves a byte range and accepts a signed token', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-stream-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const library = path.join(dir, 'music');
    await fs.cp(fixtures, library, { recursive: true });
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } }))
        .statusCode,
    ).toBe(201);
    for (let i = 0; i < 40; i += 1) {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      if (!scan.json().running && scan.json().scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const trackId = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=1', headers: admin })).json()
      .tracks[0].id as number;
    const denied = await app.inject({ method: 'GET', url: `/api/stream/${trackId}` });
    expect(denied.statusCode).toBe(401);
    const full = await app.inject({ method: 'GET', url: `/api/stream/${trackId}`, headers: admin });
    expect(full.statusCode).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    const ranged = await app.inject({
      method: 'GET',
      url: `/api/stream/${trackId}`,
      headers: { ...admin, range: 'bytes=0-15' },
    });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.headers['content-range']).toMatch(/^bytes 0-15\//);
    expect(ranged.rawPayload.length).toBe(16);
    const beyond = await app.inject({
      method: 'GET',
      url: `/api/stream/${trackId}`,
      headers: { ...admin, range: 'bytes=99999999-99999999' },
    });
    expect(beyond.statusCode).toBe(416);
    const signed = await app.inject({ method: 'GET', url: `/api/stream-token/${trackId}`, headers: admin });
    const open = await app.inject({ method: 'GET', url: `/api/stream/${trackId}?st=${signed.json().token}` });
    expect(open.statusCode).toBe(200);
    const expired = app.ctx.tokens.sign(trackId, 'x', -1000).token;
    const stale = await app.inject({ method: 'GET', url: `/api/stream/${trackId}?st=${expired}` });
    expect(stale.statusCode).toBe(401);
    const transcoded = await app.inject({ method: 'GET', url: `/api/stream/${trackId}?transcode=1`, headers: admin });
    if (ffmpegOnPath()) {
      expect(transcoded.statusCode).toBe(200);
      expect(transcoded.headers['content-type']).toContain('audio/mpeg');
      expect(transcoded.rawPayload.length).toBeGreaterThan(32);
    } else {
      expect(transcoded.statusCode).toBe(501);
    }
  });

  it('stores an upload in the guest folder and rejects junk', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-up-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, uploadsDir: path.join(dir, 'uploads'), quiet: true });
    apps.push(app);
    const session = await prepareHost(app, 'Češka');
    const guest = bearer(session.userToken);
    const admin = bearer(session.adminToken);
    const mp3 = await fs.readFile(path.join(fixtures, 'Češka', 'Cesarić - Cesarica.mp3'));
    const boundary = 'hjboundary';
    const body = multipart(boundary, 'Cesarić.mp3', mp3);
    const uploaded = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...guest, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(uploaded.statusCode).toBe(200);
    const trackId = uploaded.json().trackId as number;
    const again = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...guest, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart(boundary, 'Cesarić.mp3', mp3),
    });
    expect(again.json().duplicate).toBe(true);
    expect(again.json().trackId).toBe(trackId);
    const junk = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...guest, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart(boundary, 'notes.mp3', Buffer.from('this is not audio')),
    });
    expect(junk.statusCode).toBe(400);
    const folders = await app.inject({ method: 'GET', url: '/api/admin/upload-folders', headers: admin });
    expect(folders.json().folders[0].folderName).toBe('Češka');
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/admin/upload-folders/${folders.json().folders[0].id}`,
      headers: admin,
      payload: { folderName: 'Guests' },
    });
    expect(renamed.statusCode).toBe(200);
    const found = await app.inject({ method: 'GET', url: '/api/library/tracks?limit=10', headers: guest });
    expect((found.json().tracks as { id: number; relDir: string }[]).some((track) => track.relDir === 'Guests')).toBe(
      true,
    );
    app.ctx.settings.set('max_uploads_per_user', 1);
    const extra = await fs.readFile(path.join(fixtures, 'plain.m4a'));
    const quota = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...guest, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipart(boundary, 'plain.m4a', extra),
    });
    expect(quota.statusCode).toBe(409);
  });
});

function multipart(boundary: string, filename: string, bytes: Buffer): Buffer {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([head, bytes, tail]);
}
