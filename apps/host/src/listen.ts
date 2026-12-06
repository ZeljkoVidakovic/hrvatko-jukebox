export function isAddrInUse(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === 'EADDRINUSE';
}

/** Try startPort, then the next ports, up to `attempts` times (about 20). */
export async function choosePort(
  tryListen: (port: number) => Promise<void>,
  startPort: number,
  attempts = 20,
): Promise<number> {
  if (!Number.isInteger(startPort) || startPort < 1 || startPort > 65535) {
    throw new Error(`Invalid listen port: ${startPort}`);
  }
  let last: unknown;
  const limit = Math.max(1, attempts);
  for (let offset = 0; offset < limit; offset += 1) {
    const port = startPort + offset;
    if (port > 65535) break;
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
