import fs from 'node:fs';
import path from 'node:path';

export type InstanceLock = { ok: true; release: () => void } | { ok: false; pid: number };

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid(file: string): number | null {
  try {
    const value = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * One host process per data directory. A lock whose pid is no longer running
 * is removed so a crash does not block the next start.
 */
export async function acquireInstanceLockWithRetry(dataDir: string, waitMs: number): Promise<InstanceLock> {
  const deadline = Date.now() + waitMs;
  let last = acquireInstanceLock(dataDir);
  while (!last.ok && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    last = acquireInstanceLock(dataDir);
  }
  return last;
}

export function acquireInstanceLock(dataDir: string): InstanceLock {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'host.lock');
  const attempt = (): InstanceLock | 'retry' => {
    let fd: number;
    try {
      fd = fs.openSync(file, 'wx');
    } catch {
      const pid = readPid(file);
      if (pid != null && isAlive(pid)) return { ok: false, pid };
      fs.rmSync(file, { force: true });
      return 'retry';
    }
    fs.writeFileSync(fd, String(process.pid));
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        try {
          fs.closeSync(fd);
        } catch {
          /* already closed */
        }
        try {
          if (readPid(file) === process.pid) fs.rmSync(file, { force: true });
        } catch {
          /* already gone */
        }
      },
    };
  };
  const first = attempt();
  if (first !== 'retry') return first;
  const second = attempt();
  if (second === 'retry') return { ok: false, pid: readPid(file) ?? 0 };
  return second;
}
