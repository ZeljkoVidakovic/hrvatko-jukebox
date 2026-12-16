import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { bearer, prepareHost } from './session.js';

const fakeMpv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/fake-mpv.ts');
const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/audio');

describe('queue fairness', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  async function boot() {
    process.env.HJ_DISABLE_PLAYER = '0';
    process.env.PLAYER_BIN = fakeMpv;
    process.env.FAKE_MPV_DURATION_MS = '60000';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-fair-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app, 'Ana');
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
      const body = scan.json();
      if (!body.running && body.scanned > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const tracks = (
      await app.inject({ method: 'GET', url: '/api/library/tracks?limit=10', headers: guest })
    ).json().tracks as { id: number }[];
    expect(tracks.length).toBeGreaterThanOrEqual(3);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'party', perUserLimit: 1, queueMode: 'fair', allowDuplicates: false },
    });
    const other = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Borna' },
    });
    expect(other.statusCode).toBe(201);
    return { app, admin, guest, borna: bearer(other.json().userToken as string), tracks, session };
  }

  it('returns the slot when the song starts and blocks a second waiting song', async () => {
    const { app, admin, guest, tracks } = await boot();
    const hold = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: admin,
      payload: { trackId: tracks[0]!.id },
    });
    expect(hold.statusCode).toBe(201);
    const first = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    expect(first.statusCode).toBe(201);
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[2]!.id },
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('LIMIT_REACHED');

    const next = await app.inject({ method: 'POST', url: '/api/admin/player/next', headers: admin, payload: {} });
    expect(next.statusCode).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[2]!.id },
    });
    expect(again.statusCode).toBe(201);
    const still = await app.inject({
      method: 'POST',
      url: '/api/admin/queue',
      headers: admin,
      payload: { trackIds: [tracks[0]!.id] },
    });
    expect(still.statusCode).toBe(201);
    const third = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[0]!.id },
    });
    expect(third.statusCode).toBe(409);
  });

  it('frees a slot when a waiting song is removed and not when the playing song is skipped', async () => {
    const { app, admin, guest, tracks } = await boot();
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    const added = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    const itemId = added.json().itemId as number;
    const before = await app.inject({ method: 'GET', url: '/api/me', headers: guest });
    expect(before.json().quota.used).toBe(1);
    await app.inject({ method: 'DELETE', url: `/api/admin/queue/${itemId}`, headers: admin });
    const after = await app.inject({ method: 'GET', url: '/api/me', headers: guest });
    expect(after.json().quota.used).toBe(0);
    const replacement = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    expect(replacement.statusCode).toBe(201);
    await app.inject({ method: 'POST', url: '/api/admin/player/next', headers: admin, payload: {} });
    const playing = await app.inject({ method: 'GET', url: '/api/me', headers: guest });
    expect(playing.json().quota.used).toBe(0);
    await app.inject({ method: 'POST', url: '/api/admin/player/next', headers: admin, payload: {} });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: guest })).json().quota.used).toBe(0);
  });

  it('keeps existing songs when the limit drops, then allows adds when it is removed', async () => {
    const { app, admin, guest, tracks } = await boot();
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: 2 },
    });
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    expect(
      (await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId: tracks[1]!.id } }))
        .statusCode,
    ).toBe(201);
    expect(
      (await app.inject({ method: 'POST', url: '/api/queue', headers: guest, payload: { trackId: tracks[2]!.id } }))
        .statusCode,
    ).toBe(201);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: 1 },
    });
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/admin/queue',
      headers: admin,
      payload: { trackIds: [tracks[0]!.id], position: 'end' },
    });
    expect(blocked.statusCode).toBe(201);
    const guestBlocked = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[0]!.id },
    });
    expect(guestBlocked.statusCode).toBe(409);
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { perUserLimit: null },
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[0]!.id },
    });
    expect(opened.statusCode).toBe(409);
    expect(opened.json().error.code).toBe('ALREADY_QUEUED');
  });

  it('blocks a duplicate, rejects personal mode, and lets exactly one concurrent add through', async () => {
    const { app, admin, guest, borna, tracks } = await boot();
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    const ana = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    expect(ana.statusCode).toBe(201);
    const dup = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: borna,
      payload: { trackId: tracks[1]!.id },
    });
    expect(dup.statusCode).toBe(409);
    expect(String(dup.json().error.message)).toContain('Ana');

    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'personal' },
    });
    const personal = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: borna,
      payload: { trackId: tracks[2]!.id },
    });
    expect(personal.statusCode).toBe(201);
    const bornaMe = await app.inject({ method: 'GET', url: '/api/me', headers: borna });
    await app.inject({
      method: 'POST',
      url: `/api/admin/users/${bornaMe.json().user.id}/clear-queue`,
      headers: admin,
      payload: {},
    });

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
      payload: { trackId: tracks[0]!.id },
    });
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error.code).toBe('GUESTS_CANNOT_ADD');
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { guestsCanQueue: true },
    });

    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'party', allowDuplicates: true, perUserLimit: 1 },
    });
    const [left, right] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/queue', headers: borna, payload: { trackId: tracks[1]!.id } }),
      app.inject({ method: 'POST', url: '/api/queue', headers: borna, payload: { trackId: tracks[2]!.id } }),
    ]);
    const statuses = [left.statusCode, right.statusCode].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('ends the party, rotates the join code, and keeps a banned user’s songs until cleared', async () => {
    const { app, admin, guest, session, tracks } = await boot();
    await app.inject({ method: 'POST', url: '/api/queue', headers: admin, payload: { trackId: tracks[0]!.id } });
    const added = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[1]!.id },
    });
    expect(added.statusCode).toBe(201);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: guest });
    const userId = me.json().user.id as string;
    await app.inject({ method: 'POST', url: `/api/admin/users/${userId}/ban`, headers: admin, payload: {} });
    const kept = await app.inject({ method: 'GET', url: '/api/queue', headers: admin });
    expect(kept.json().items.length).toBe(1);
    const bannedAdd = await app.inject({
      method: 'POST',
      url: '/api/queue',
      headers: guest,
      payload: { trackId: tracks[2]!.id },
    });
    expect(bannedAdd.statusCode).toBe(403);
    await app.inject({ method: 'POST', url: `/api/admin/users/${userId}/clear-queue`, headers: admin, payload: {} });
    expect((await app.inject({ method: 'GET', url: '/api/queue', headers: admin })).json().items).toEqual([]);

    const ended = await app.inject({ method: 'POST', url: '/api/admin/party/end', headers: admin, payload: {} });
    expect(ended.statusCode).toBe(200);
    const stale = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Iva' },
    });
    expect(stale.statusCode).toBe(403);
    const fresh = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: ended.json().joinToken, nickname: 'Iva' },
    });
    expect(fresh.statusCode).toBe(201);

    const qr = await app.inject({ method: 'GET', url: '/api/admin/qr', headers: admin });
    expect(qr.statusCode).toBe(200);
    expect(qr.json().svg).toContain('<svg');
    expect(qr.json().url).toContain('t=');
    const hello = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(hello.json().name).toBe('Hrvatko Jukebox');
    expect(hello.json().pcUrl).toContain('hrvatkojukebox');
    const invite = await app.inject({ method: 'GET', url: '/api/invite', headers: admin });
    expect(invite.statusCode).toBe(200);
    expect(invite.json().svg).toContain('<svg');
  });
});
