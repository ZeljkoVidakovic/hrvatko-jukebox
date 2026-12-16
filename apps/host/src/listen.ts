import net from 'node:net';

/**
 * True when something already accepts TCP connections on 127.0.0.1:<port>.
 * Windows lets another program hold 127.0.0.1:<port> while we bind 0.0.0.0:<port>,
 * and then http://localhost:<port> reaches that program instead of the jukebox.
 */
export function localPortAccepting(port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export function isAddrInUse(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { code?: string }).code;
  return code === 'EADDRINUSE' || code === 'EACCES';
}

/** Try startPort, then the next ports, up to `attempts` times (about 20). */
export async function choosePort(
  tryListen: (port: number) => Promise<void>,
  startPort: number,
  attempts = 20,
  isTaken: (port: number) => Promise<boolean> = localPortAccepting,
): Promise<number> {
  if (!Number.isInteger(startPort) || startPort < 1 || startPort > 65535) {
    throw new Error(`Invalid listen port: ${startPort}`);
  }
  let last: unknown;
  const limit = Math.max(1, attempts);
  for (let offset = 0; offset < limit; offset += 1) {
    const port = startPort + offset;
    if (port > 65535) break;
    if (await isTaken(port)) {
      last = new Error(`127.0.0.1:${port} is already used by another program`);
      continue;
    }
    try {
      await tryListen(port);
      return port;
    } catch (error) {
      if (!isAddrInUse(error)) throw error;
      last = error;
    }
  }
  const detail = last instanceof Error ? last.message : 'address in use';
  throw new Error(`No free port after ${limit} attempts starting at ${startPort}: ${detail}`);
}

/** Prefer port 80, then 8787 and the next twenty ports. */
export function jukeboxPortOrder(explicitPort?: number | null): number[] {
  if (explicitPort && explicitPort !== 80) return Array.from({ length: 20 }, (_, i) => explicitPort + i).filter((port) => port <= 65535);
  return [80, ...Array.from({ length: 20 }, (_, i) => 8787 + i)];
}

export async function chooseJukeboxPort(
  tryListen: (port: number) => Promise<void>,
  explicitPort?: number | null,
  isTaken: (port: number) => Promise<boolean> = localPortAccepting,
): Promise<number> {
  const order = jukeboxPortOrder(explicitPort);
  let last: unknown;
  for (const port of order) {
    if (await isTaken(port)) {
      last = new Error(`127.0.0.1:${port} is already used by another program`);
      continue;
    }
    try {
      await tryListen(port);
      return port;
    } catch (error) {
      if (!isAddrInUse(error)) throw error;
      last = error;
    }
  }
  const detail = last instanceof Error ? last.message : 'address in use';
  throw new Error(`No free port after trying ${order[0]} then 8787+: ${detail}`);
}
