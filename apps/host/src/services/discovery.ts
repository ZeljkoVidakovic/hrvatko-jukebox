export type DiscoveredKind = 'chromecast' | 'androidtv' | 'airplay' | 'dial' | 'dlna' | 'browser';

export interface DiscoveredTv {
  id: string;
  name: string;
  type: DiscoveredKind;
  ip: string;
  port?: number;
  location?: string;
  canCastPage: boolean;
  canPlayAudio: boolean;
}

export function parseSsdpHeaders(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const split = line.indexOf(':');
    if (split < 1) continue;
    headers[line.slice(0, split).trim().toLowerCase()] = line.slice(split + 1).trim();
  }
  return headers;
}

export function classifySsdp(headers: Record<string, string>): DiscoveredKind {
  const hay = `${headers.st ?? ''} ${headers.usn ?? ''} ${headers.server ?? ''}`.toLowerCase();
  if (hay.includes('dial')) return 'dial';
  if (hay.includes('mediarenderer') || hay.includes('avtransport')) return 'dlna';
  if (hay.includes('chromecast') || hay.includes('googlecast')) return 'chromecast';
  return 'dial';
}

export function classifyMdns(service: string): DiscoveredKind {
  if (service.includes('googlecast')) return 'chromecast';
  if (service.includes('androidtvremote')) return 'androidtv';
  if (service.includes('airplay')) return 'airplay';
  return 'browser';
}

export function discoveredFromSsdp(headers: Record<string, string>): DiscoveredTv | null {
  const location = headers.location;
  if (!location) return null;
  let host: string;
  try {
    host = new URL(location).hostname;
  } catch {
    return null;
  }
  const type = classifySsdp(headers);
  const name = headers['server'] || headers['usn'] || host;
  return {
    id: `ssdp:${headers.usn || location}`,
    name,
    type,
    ip: host,
    location,
    canCastPage: type === 'dial' || type === 'chromecast',
    canPlayAudio: type === 'dlna' || type === 'chromecast' || type === 'airplay',
  };
}

export function mergeTvLists(
  registered: { id: string; name: string | null; ip?: string | null; online: boolean; code?: string; screen?: string }[],
  discovered: DiscoveredTv[],
): { id: string; name: string; type: string; ip: string; source: 'registered' | 'discovered' | 'both'; canCastPage: boolean; canPlayAudio: boolean; online?: boolean }[] {
  const out: { id: string; name: string; type: string; ip: string; source: 'registered' | 'discovered' | 'both'; canCastPage: boolean; canPlayAudio: boolean; online?: boolean }[] = [];
  const seen = new Set<string>();
  for (const row of registered) {
    const ip = row.ip || '';
    const match = discovered.find((item) => item.ip && ip && item.ip === ip);
    out.push({
      id: row.id,
      name: row.name || `TV ${row.code ?? ''}`.trim(),
      type: 'browser',
      ip,
      source: match ? 'both' : 'registered',
      canCastPage: true,
      canPlayAudio: false,
      online: row.online,
    });
    seen.add(row.id);
    if (match) seen.add(match.id);
  }
  for (const item of discovered) {
    if (seen.has(item.id) || out.some((row) => row.ip && item.ip && row.ip === item.ip)) continue;
    out.push({
      id: item.id,
      name: item.name,
      type: item.type,
      ip: item.ip,
      source: 'discovered',
      canCastPage: item.canCastPage,
      canPlayAudio: item.canPlayAudio,
    });
  }
  return out;
}

export function dlnaSetAvTransportXml(streamUrl: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">
      <InstanceID>0</InstanceID>
      <CurrentURI>${escapeXml(streamUrl)}</CurrentURI>
      <CurrentURIMetaData></CurrentURIMetaData>
    </u:SetAVTransportURI>
  </s:Body>
</s:Envelope>`;
}

export function castReceiverUrl(origin: string, screen: string, appId: string): { appId: string; url: string } | null {
  const id = appId.trim();
  if (!id) return null;
  return { appId: id, url: `${origin}/tv?screen=${encodeURIComponent(screen || 'mixed')}` };
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch] ?? ch);
}
