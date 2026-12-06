export interface JoinTarget {
  apiBase: string;
  joinToken: string;
  hostId: string;
}

export function parseJoinUrl(raw: string): JoinTarget | null {
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?/.exec(raw.trim());
  if (!match) return null;
  const protocol = match[1];
  const host = match[2];
  const path = match[3] || '/';
  const query = match[4] ?? '';
  if (!protocol || !host || !path.endsWith('/join')) return null;
  const joinToken = param(query, 't');
  const hostId = param(query, 'h');
  if (!joinToken || !hostId) return null;
  return { apiBase: `${protocol}://${host}`, joinToken, hostId };
}

function param(query: string, key: string): string | null {
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (decodeURIComponent(part.slice(0, eq)) !== key) continue;
    const value = decodeURIComponent(part.slice(eq + 1));
    if (value) return value;
  }
  return null;
}
