import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { choosePort, localPortAccepting } from '../src/listen.js';

describe('0.3.2 hotfixes', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('does not ask browsers to upgrade to https when serving plain http', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-csp-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    const res = await app.inject({ method: 'GET', url: '/api/hello' });
    const csp = String(res.headers['content-security-policy'] ?? '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(res.headers['strict-transport-security']).toBeUndefined();
    await app.close();
  });

  it('skips a port that another program already serves on 127.0.0.1', async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const taken = (blocker.address() as net.AddressInfo).port;
    try {
      expect(await localPortAccepting(taken)).toBe(true);
      const tried: number[] = [];
      const port = await choosePort(
        async (candidate) => {
          tried.push(candidate);
        },
        taken,
        3,
      );
      expect(port).not.toBe(taken);
      expect(tried).not.toContain(taken);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
