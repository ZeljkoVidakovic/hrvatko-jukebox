import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { loadfileCommand, playbackFailedMessage } from '../src/services/loadfile.js';
import { probeMpvVersion } from '../src/services/player.js';
import { bearer, prepareHost } from './session.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fakeMpv = path.join(repoRoot, 'scripts/fake-mpv.ts');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

async function waitFor(run: () => Promise<boolean>, label: string): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if (await run()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out: ${label}`);
}

describe('0.6.0 batch A', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fsPromises.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  async function boot(durationMs = '8000') {
    process.env.HJ_DISABLE_PLAYER = '0';
    process.env.PLAYER_BIN = fakeMpv;
    process.env.FAKE_MPV_DURATION_MS = durationMs;
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-v06a-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const library = path.join(dir, 'music');
    await fsPromises.cp(fixtures, library, { recursive: true });
    expect(
      (await app.inject({ method: 'POST', url: '/api/admin/library/roots', headers: admin, payload: { path: library } }))
        .statusCode,
    ).toBe(201);
    await waitFor(async () => {
      const scan = await app.inject({ method: 'GET', url: '/api/admin/library/scan', headers: admin });
      const body = scan.json() as { running?: boolean; scanned?: number };
      return !body.running && (body.scanned ?? 0) > 0;
    }, 'scan');
    const tracks = (await app.inject({ method: 'GET', url: '/api/library/tracks?limit=10', headers: admin })).json()
      .tracks as { id: number }[];
    expect(tracks.length).toBeGreaterThanOrEqual(2);
    return { app, admin, tracks, session };
  }

  it('builds mpv 0.38+ loadfile arrays with index before options', () => {
    expect(loadfileCommand('/music/a.mp3', 'replace', 0)).toEqual(['loadfile', '/music/a.mp3', 'replace', -1, 'start=0']);
    expect(loadfileCommand('/music/a.mp3', 'replace', 1500)).toEqual([
      'loadfile',
      '/music/a.mp3',
      'replace',
      -1,
      'start=1.500',
    ]);
    expect(loadfileCommand('/music/b.mp3', 'append')).toEqual(['loadfile', '/music/b.mp3', 'append']);
    expect(loadfileCommand('http://radio.example/stream', 'replace')).toEqual([
      'loadfile',
      'http://radio.example/stream',
      'replace',
      -1,
      'start=0',
    ]);
    expect(playbackFailedMessage(new Error('The loadfile option must be an integer: start=0'))).toBe(
      'Playback failed: The loadfile option must be an integer: start=0',
    );
  });

  it('logs mpv --version from the player binary', () => {
    const version = probeMpvVersion(fakeMpv);
    expect(version).toMatch(/mpv 0\.42\.0-fake/);
  });

  it('sends a valid loadfile to mpv, seeks, mutes, and restarts after 3s', async () => {
    const { app, admin, tracks } = await boot('8000');
    const first = await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    const second = await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[1]!.id } });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    const command = app.ctx.player.lastReplaceLoadfile;
    expect(command?.[0]).toBe('loadfile');
    expect(command?.[2]).toBe('replace');
    expect(command?.[3]).toBe(-1);
    expect(String(command?.[4])).toMatch(/^start=/);

    const playing = (await app.inject({ method: 'GET', url: '/api/queue', headers: admin })).json();
    expect(playing.nowPlaying.track.id).toBe(tracks[0]!.id);

    const seek = await app.inject({
      method: 'POST',
      url: '/api/admin/player/seek',
      headers: admin,
      payload: { positionMs: 4500 },
    });
    expect(seek.statusCode).toBe(200);
    expect(seek.json().positionMs).toBeGreaterThanOrEqual(4000);

    const rewind = await app.inject({
      method: 'POST',
      url: '/api/admin/player/nudge',
      headers: admin,
      payload: { deltaMs: -1000 },
    });
    expect(rewind.json().positionMs).toBeGreaterThanOrEqual(3000);
    expect(rewind.json().positionMs).toBeLessThanOrEqual(5000);

    const previous = await app.inject({ method: 'POST', url: '/api/admin/player/previous', headers: admin });
    expect(previous.json().playback.positionMs).toBeLessThan(500);
    expect(previous.json().queue.nowPlaying.track.id).toBe(tracks[0]!.id);

    const muted = await app.inject({
      method: 'POST',
      url: '/api/admin/player/mute',
      headers: admin,
      payload: { muted: true },
    });
    expect(muted.json().muted).toBe(true);

    await app.inject({ method: 'POST', url: '/api/admin/player/seek', headers: admin, payload: { positionMs: 200 } });
    await app.inject({ method: 'POST', url: '/api/admin/player/previous', headers: admin });
  });

  it('serves /api/health steps and /api/stream/current with ranges', async () => {
    const { app, admin, tracks, session } = await boot('8000');
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().ready).toBe(true);
    expect(health.json().steps.map((step: { id: string }) => step.id)).toEqual(['server', 'player', 'scan']);
    expect(health.json().steps.every((step: { done: boolean }) => step.done)).toBe(true);
    expect(health.headers['access-control-allow-origin']).toBe('*');

    const starting = await app.inject({ method: 'GET', url: '/starting.html' });
    expect(starting.statusCode).toBe(200);
    expect(starting.body).toContain('Hrvatko Jukebox is starting');
    expect(starting.body).toContain('/api/health');

    const empty = await app.inject({ method: 'GET', url: '/api/stream/current', headers: admin });
    expect(empty.statusCode).toBe(404);

    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    const token = await app.inject({ method: 'GET', url: '/api/stream-token/current', headers: bearer(session.userToken) });
    expect(token.statusCode).toBe(200);
    const ranged = await app.inject({
      method: 'GET',
      url: `/api/stream/current?st=${token.json().token}`,
      headers: { range: 'bytes=0-15' },
    });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.headers['accept-ranges']).toBe('bytes');
    expect(ranged.rawPayload.length).toBe(16);
  });

  it('opens a starting page from the Windows shortcut and copies it in the package', () => {
    const vbs = fs.readFileSync(path.join(repoRoot, 'packaging/windows/open-jukebox.vbs'), 'utf8');
    expect(vbs).toMatch(/starting\.html/);
    expect(vbs).not.toMatch(/host-url\.txt/);
    const html = fs.readFileSync(path.join(repoRoot, 'packaging/windows/starting.html'), 'utf8');
    expect(html).toMatch(/Taking longer than usual/);
    const pack = fs.readFileSync(path.join(repoRoot, 'scripts/package-win.mjs'), 'utf8');
    expect(pack).toMatch(/starting\.html/);
    const tray = fs.readFileSync(path.join(repoRoot, 'apps/host/src/tray.ts'), 'utf8');
    expect(tray).toMatch(/Starting…/);
    expect(tray).toMatch(/Play \/ Pause/);
    const manifest = fs.readFileSync(
      path.join(repoRoot, 'apps/android/android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toMatch(/FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
    expect(manifest).toMatch(/PlaybackService/);
  });
});
