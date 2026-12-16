import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { foldContains, foldName, nameMatches } from '../src/services/banned-names.js';
import { bearer, prepareHost } from './session.js';

describe('0.6.0 batch B', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function boot() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-v06b-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    return { app, admin: bearer(session.adminToken), session };
  }

  it('folds Croatian letters and look-alikes for banned names', () => {
    expect(foldName('ČćŠŽĐ')).toBe('ccszd');
    expect(foldContains('B.i t_ch')).toBe('bitch');
    expect(nameMatches('$hit', 'contains', 'shit')).toBe(true);
    expect(nameMatches('jebi123', 'contains', 'jebi')).toBe(true);
    expect(nameMatches('Marko', 'exact', 'marko')).toBe(true);
    expect(nameMatches('Ana', 'contains', 'fuck')).toBe(false);
  });

  it('turns join approval on for bar and off for personal', async () => {
    const { app, admin } = await boot();
    expect((await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin })).json().joinApproval).toBe('off');
    await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { partyMode: 'bar' } });
    expect((await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin })).json().joinApproval).toBe('on');
    await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { partyMode: 'personal' } });
    expect((await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin })).json().joinApproval).toBe('off');
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: admin,
      payload: { partyMode: 'bar', joinApproval: 'off' },
    });
    expect((await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin })).json().joinApproval).toBe('off');
  });

  it('holds a new guest until the admin approves or rename-approves', async () => {
    const { app, admin, session } = await boot();
    await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { joinApproval: 'on' } });
    const join = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Borna' },
    });
    expect(join.statusCode).toBe(201);
    expect(join.json().status).toBe('pending');
    const userId = join.json().user.id as string;
    const guest = bearer(join.json().userToken);
    const blocked = await app.inject({ method: 'GET', url: '/api/queue', headers: guest });
    expect(blocked.statusCode).toBe(403);
    const pending = await app.inject({ method: 'GET', url: '/api/members?status=pending', headers: admin });
    expect(pending.json().members.some((row: { id: string }) => row.id === userId)).toBe(true);
    const renamed = await app.inject({
      method: 'POST',
      url: `/api/members/${userId}/approve`,
      headers: admin,
      payload: { nickname: 'BornaB' },
    });
    expect(renamed.statusCode).toBe(200);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: guest });
    expect(me.json().user.nickname).toBe('BornaB');
    expect((await app.inject({ method: 'GET', url: '/api/queue', headers: guest })).statusCode).toBe(200);
  });

  it('rejects banned names without saying which word matched', async () => {
    const { app, admin, session } = await boot();
    const join = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'jebi123' },
    });
    expect(join.statusCode).toBe(400);
    expect(join.json().error.code).toBe('NAME_BANNED');
    expect(join.json().error.message).toMatch(/isn't allowed/i);
    expect(join.json().error.message.toLowerCase()).not.toContain('jebi');
    const extra = await app.inject({
      method: 'POST',
      url: '/api/admin/banned-names',
      headers: admin,
      payload: { kind: 'exact', pattern: 'X Æ A-12' },
    });
    expect(extra.statusCode).toBe(201);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Ana' },
    });
    expect(ok.statusCode).toBe(201);
    const flagged = await app.inject({
      method: 'POST',
      url: '/api/admin/banned-names',
      headers: admin,
      payload: { kind: 'exact', pattern: 'Ana' },
    });
    expect(flagged.statusCode).toBe(201);
    const users = await app.inject({ method: 'GET', url: '/api/admin/users', headers: admin });
    expect(users.json().users.some((row: { nickname: string; flagged?: boolean }) => row.nickname === 'Ana' && row.flagged)).toBe(
      true,
    );
    const exported = await app.inject({ method: 'GET', url: '/api/admin/banned-names/export', headers: admin });
    expect(exported.body).toMatch(/contains:fuck/);
    expect(exported.body).toMatch(/exact:Ana/);
  });

  it('shows approved guest names on the TV ticker and hides them per TV', async () => {
    const { app, admin, session } = await boot();
    await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { joinApproval: 'on' } });
    const pending = await app.inject({
      method: 'POST',
      url: '/api/join',
      payload: { joinToken: session.joinToken, nickname: 'Iva' },
    });
    const tv = await app.inject({ method: 'GET', url: '/api/tv?tvId=tv-ticker' });
    expect(tv.json().guests).not.toContain('Iva');
    await app.inject({
      method: 'POST',
      url: `/api/members/${pending.json().user.id}/approve`,
      headers: admin,
      payload: {},
    });
    const after = await app.inject({ method: 'GET', url: '/api/tv' });
    expect(after.json().show.names).toBe(true);
    expect(after.json().guests).toContain('Iva');
    app.ctx.tvs.upsert({ id: 'tv-ticker', name: 'Bar' });
    await app.inject({ method: 'PATCH', url: '/api/admin/tvs/tv-ticker', headers: admin, payload: { showNames: false } });
    const hidden = await app.inject({ method: 'GET', url: '/api/tv?tvId=tv-ticker' });
    expect(hidden.json().guests).toEqual([]);
  });
});
