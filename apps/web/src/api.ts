export function apiBase(): string {
  return (localStorage.getItem('hj.apiBase') ?? '').replace(/\/$/, '');
}

export function absoluteUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  return `${apiBase()}${path}`;
}

export function userToken(): string | null {
  return localStorage.getItem('hj.userToken');
}

export function adminToken(): string | null {
  return localStorage.getItem('hj.adminToken');
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export function staffToken(): string | null {
  return localStorage.getItem('hj.staffToken');
}

/** Admin bearer belongs on /host. The guest app must not act as admin in the same browser. */
export function onAdminSurface(): boolean {
  return typeof location !== 'undefined' && (location.pathname.startsWith('/host') || location.pathname.startsWith('/local-admins'));
}

/** Staff calls use the staff bearer only. A waiter token is never stored as the admin token. */
export async function staffDownload(path: string, filename: string): Promise<void> {
  const headers = new Headers();
  const token = staffToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(absoluteUrl(path), { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function staffApi<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const token = staffToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(absoluteUrl(path), { ...init, headers });
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : {};
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    if (body && typeof body === 'object' && 'error' in body) {
      const error = (body as { error?: { message?: string; code?: string } }).error;
      if (error?.message) message = error.message;
    }
    throw new Error(message);
  }
  return body as T;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const user = userToken();
  const admin = onAdminSurface() ? adminToken() : null;
  if (user && !headers.has('authorization')) headers.set('authorization', `Bearer ${user}`);
  if (admin) headers.set('x-admin-token', admin);
  const res = await fetch(absoluteUrl(path), { ...init, headers });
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
