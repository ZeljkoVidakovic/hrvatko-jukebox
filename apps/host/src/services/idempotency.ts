import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';

const DAY = 24 * 60 * 60 * 1000;

export interface IdempotentHit<T> {
  status: number;
  body: T;
  replay: boolean;
}

export function headerKey(headers: { [key: string]: string | string[] | undefined }): string | undefined {
  const value = headers['idempotency-key'];
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() || undefined;
}

export function runIdempotent<T>(
  db: DB,
  key: string | undefined,
  actor: string,
  route: string,
  fn: () => { status: number; body: T },
): IdempotentHit<T> {
  if (!key || key.length < 8 || key.length > 200) {
    throw new HttpError(400, 'IDEMPOTENCY_REQUIRED', 'Send an Idempotency-Key header');
  }
  db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(Date.now() - DAY);
  const existing = db
    .prepare('SELECT status, response FROM idempotency_keys WHERE key = ? AND actor = ? AND route = ?')
    .get(key, actor, route) as { status: number; response: string } | undefined;
  if (existing) return { status: existing.status, body: JSON.parse(existing.response) as T, replay: true };
  const result = fn();
  try {
    db.prepare(
      `INSERT INTO idempotency_keys(key, actor, route, status, response, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(key, actor, route, result.status, JSON.stringify(result.body), Date.now());
  } catch (error) {
    if (!String(error).includes('UNIQUE')) throw error;
    const again = db
      .prepare('SELECT status, response FROM idempotency_keys WHERE key = ? AND actor = ? AND route = ?')
      .get(key, actor, route) as { status: number; response: string } | undefined;
    if (again) return { status: again.status, body: JSON.parse(again.response) as T, replay: true };
    throw error;
  }
  return { ...result, replay: false };
}
