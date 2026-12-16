import dgram from 'node:dgram';
import { discoveredFromSsdp, parseSsdpHeaders, type DiscoveredTv } from './discovery.js';

const SEARCHES = [
  'urn:dial-multiscreen-org:service:dial:1',
  'urn:schemas-upnp-org:device:MediaRenderer:1',
  'ssdp:all',
];

export function ssdpSearchMessage(st: string): string {
  return [`M-SEARCH * HTTP/1.1`, `HOST: 239.255.255.250:1900`, `MAN: "ssdp:discover"`, `MX: 1`, `ST: ${st}`, ``, ``].join('\r\n');
}

export async function scanSsdp(timeoutMs = 1200): Promise<DiscoveredTv[]> {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const found = new Map<string, DiscoveredTv>();
  await new Promise<void>((resolve) => {
    const finish = () => {
      try {
        socket.close();
      } catch {
        /* closed */
      }
      resolve();
    };
    socket.once('error', () => finish());
    socket.on('message', (buf) => {
      const parsed = discoveredFromSsdp(parseSsdpHeaders(buf.toString('utf8')));
      if (parsed) found.set(parsed.id, parsed);
    });
    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        /* some platforms refuse */
      }
      for (const st of SEARCHES) {
        socket.send(ssdpSearchMessage(st), 1900, '239.255.255.250');
      }
      setTimeout(finish, timeoutMs);
    });
  });
  return [...found.values()];
}
