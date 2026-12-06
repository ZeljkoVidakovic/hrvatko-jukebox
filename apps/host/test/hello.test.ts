import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';

describe('GET /api/hello', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('returns host identity and keeps hostId across restarts', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-hello-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    const res = await app.inject({ method: 'GET', url: '/api/hello' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.name).toBe('Hrvatko Jukebox');
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.partyMode).toBe('personal');
    expect(body.joinLocked).toBe(false);
    expect(body.setupRequired).toBe(true);
    expect(body.hostId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    await app.close();

    const again = await buildServer({ dataDir: dir, quiet: true });
    const res2 = await again.inject({ method: 'GET', url: '/api/hello' });
    expect(res2.json().hostId).toBe(body.hostId);
    const apk = await again.inject({
      method: 'GET',
      url: '/api/hello',
      headers: { origin: 'capacitor://localhost' },
    });
    expect(apk.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    await again.close();
  });
});
