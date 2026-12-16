/** True for loopback addresses Fastify reports, including IPv4-mapped IPv6. */
export function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalised = ip.replace(/^::ffff:/, '');
  return normalised === '127.0.0.1' || normalised === '::1' || normalised === 'localhost';
}

const HOST_NAMES = new Set(['localhost', '127.0.0.1', '::1', 'hrvatkojukebox', 'hrvatkojukebox.local']);

export function hostnameOf(header: string | undefined): string {
  return (header ?? '').split(':')[0]?.toLowerCase() ?? '';
}

/** The jukebox PC itself: loopback, this machine's LAN IPs, or the easy hostnames. */
export function isJukeboxHost(ip: string | undefined, hostHeader: string | undefined, lanIps: string[] = []): boolean {
  if (isLoopback(ip)) return true;
  if (HOST_NAMES.has(hostnameOf(hostHeader))) return true;
  const normalised = (ip ?? '').replace(/^::ffff:/, '');
  return lanIps.includes(normalised);
}
