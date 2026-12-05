export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : {};
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    if (body && typeof body === 'object' && 'error' in body) {
      const error = (body as { error?: { message?: string } }).error;
      if (error?.message) message = error.message;
    }
    throw new Error(message);
  }
  return body as T;
}

export interface Track {
  id: number;
  title: string;
  artist: string;
  album: string;
  durationMs: number | null;
  artHash: string | null;
  rootId: number;
  relDir: string;
  relPath: string;
}

export interface LibraryRoot {
  id: number;
  path: string;
  label: string | null;
  kind: string;
  lastScanAt: number | null;
  lastScanStatus: string | null;
}
