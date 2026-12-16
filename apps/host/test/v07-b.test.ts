import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { chooseJukeboxPort } from '../src/listen.js';
import { prepareHost } from './session.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('0.7.0 batch B', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fsPromises.rm(dir, { recursive: true, force: true })));
  });

  it('requires matching passwords and can start fresh while keeping music roots off disk', async () => {
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-v07b-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const mismatch = await app.inject({
      method: 'POST',
      url: '/api/setup',
      payload: { username: 'owner', password: 'correct-horse', passwordAgain: 'other-horse' },
    });
    expect(mismatch.statusCode).toBe(400);

    await prepareHost(app);
    const hello = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(hello.json().hasExistingData).toBe(true);
    expect(hello.json().adminUsername).toBe('admin');

    const wiped = await app.inject({ method: 'POST', url: '/api/setup/wipe' });
    expect(wiped.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(after.json().setupRequired).toBe(true);

    const again = await app.inject({
      method: 'POST',
      url: '/api/setup',
      payload: { username: 'owner', password: 'correct-horse', passwordAgain: 'correct-horse', startFresh: true },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().adminToken).toBeTruthy();
    const named = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(named.json().adminUsername).toBe('owner');

    const accounts = await app.inject({ method: 'GET', url: '/api/admin/local-accounts' });
    expect(accounts.statusCode).toBe(200);
    expect(accounts.json().admins.some((row: { username: string }) => row.username === 'owner')).toBe(true);

    const added = await app.inject({
      method: 'POST',
      url: '/api/admin/local-accounts',
      payload: { username: 'backup', password: 'correct-horse' },
    });
    expect(added.statusCode).toBe(201);
  });

  it('falls back from port 80 EACCES to 8787', async () => {
    const port = await chooseJukeboxPort(
      async (candidate) => {
        if (candidate === 80) {
          const error = new Error('denied') as NodeJS.ErrnoException;
          error.code = 'EACCES';
          throw error;
        }
      },
      null,
      async () => false,
    );
    expect(port).toBe(8787);
  });

  it('lists the tray Open Admin flow and uninstall data cleanup', () => {
    const tray = fs.readFileSync(path.join(repoRoot, 'apps/host/src/tray.ts'), 'utf8');
    expect(tray).toMatch(/Open Admin/);
    expect(tray).toMatch(/Invite guests \(show QR\)/);
    expect(tray).toMatch(/Admin accounts/);
    expect(tray).toMatch(/Play \/ Pause/);
    const iss = fs.readFileSync(path.join(repoRoot, 'packaging/windows/hrvatko-jukebox.iss'), 'utf8');
    expect(iss).toMatch(/KEEPDATA/);
    expect(iss).toMatch(/Also delete accounts, passwords and settings/);
    expect(iss).toMatch(/UninstallSilent/);
    expect(iss).toMatch(/userappdata\}\\HrvatkoJukebox/);
    expect(iss).toMatch(/dirifempty/);
  });
});
