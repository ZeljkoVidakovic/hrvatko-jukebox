/** True for loopback addresses Fastify reports, including IPv4-mapped IPv6. */
export function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  const normalised = ip.replace(/^::ffff:/, '');
  return normalised === '127.0.0.1' || normalised === '::1' || normalised === 'localhost';
}
