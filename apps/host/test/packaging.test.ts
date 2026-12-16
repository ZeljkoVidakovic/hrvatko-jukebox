import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { acquireInstanceLock } from '../src/instance-lock.js';
import { chooseJukeboxPort, choosePort, isAddrInUse } from '../src/listen.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('windows packaging helpers', () => {
  it('walks to the next free port and stops after the attempt budget', async () => {
    const used = new Set([8787, 8788]);
    const chosen = await choosePort(async (port) => {
      if (used.has(port)) {
        const error = new Error('busy') as NodeJS.ErrnoException;
        error.code = 'EADDRINUSE';
        throw error;
      }
    }, 8787, 20);
    expect(chosen).toBe(8789);

    await expect(
      choosePort(async () => {
        const error = new Error('busy') as NodeJS.ErrnoException;
        error.code = 'EADDRINUSE';
        throw error;
      }, 8800, 3),
    ).rejects.toThrow(/No free port after 3 attempts/);

    await expect(
      choosePort(async () => {
        throw new Error('permission');
      }, 8800, 3),
    ).rejects.toThrow('permission');
    expect(isAddrInUse({ code: 'EADDRINUSE' })).toBe(true);
    expect(isAddrInUse({ code: 'EACCES' })).toBe(true);

    const afterDenied = await chooseJukeboxPort(
      async (port) => {
        if (port === 80) {
          const error = new Error('denied') as NodeJS.ErrnoException;
          error.code = 'EACCES';
          throw error;
        }
      },
      null,
      async () => false,
    );
    expect(afterDenied).toBe(8787);
  });

  it('keeps a single instance lock and replaces a dead one', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-lock-'));
    const first = acquireInstanceLock(dir);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = acquireInstanceLock(dir);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.pid).toBe(process.pid);
    first.release();
    const third = acquireInstanceLock(dir);
    expect(third.ok).toBe(true);
    if (third.ok) third.release();

    fs.writeFileSync(path.join(dir, 'host.lock'), '2147483646');
    const replaced = acquireInstanceLock(dir);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) replaced.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('does not embed publisher checksums in the fetch scripts', () => {
    const dir = path.join(repoRoot, 'packaging', 'windows');
    for (const name of ['fetch-mpv.ps1', 'fetch-ffmpeg.ps1', 'fetch-node.ps1', 'publisher-checksum.ps1']) {
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      expect(text, name).toMatch(/checksum/i);
      expect(text, name).toMatch(/Refus/);
      expect(text, name).not.toMatch(/[0-9a-fA-F]{64}/);
    }
  });
});
