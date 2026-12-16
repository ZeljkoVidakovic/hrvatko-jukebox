import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';

export type BannedKind = 'exact' | 'contains';

const LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '@': 'a',
  $: 's',
};

export function foldName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[01345@$]/g, (ch) => LOOKALIKES[ch] ?? ch);
}

export function foldContains(value: string): string {
  return foldName(value).replace(/[\s._-]+/g, '');
}

export function nameMatches(nickname: string, kind: BannedKind, pattern: string): boolean {
  if (kind === 'exact') return foldName(nickname) === foldName(pattern);
  return foldContains(nickname).includes(foldContains(pattern));
}

const NAME_BLOCKED = 'This name isn\'t allowed, please pick another';

export class BannedNamesService {
  constructor(
    private readonly db: DB,
    private readonly audit: AuditLog,
  ) {}

  list() {
    return this.db
      .prepare('SELECT id, kind, pattern, created_at AS createdAt FROM banned_names ORDER BY id')
      .all() as { id: number; kind: BannedKind; pattern: string; createdAt: number }[];
  }

  add(kind: BannedKind, pattern: string): { id: number } {
    const clean = pattern.trim().slice(0, 40);
    if (!clean) throw new HttpError(400, 'VALIDATION', 'Enter a name or word');
    if (kind !== 'exact' && kind !== 'contains') throw new HttpError(400, 'VALIDATION', 'Choose exact or contains');
    const row = this.db
      .prepare('INSERT INTO banned_names(kind, pattern, created_at) VALUES (?, ?, ?) RETURNING id')
      .get(kind, clean, Date.now()) as { id: number };
    return row;
  }

  remove(id: number): void {
    const result = this.db.prepare('DELETE FROM banned_names WHERE id = ?').run(id);
    if (result.changes === 0) throw new HttpError(404, 'NOT_FOUND', 'Entry not found');
  }

  exportText(): string {
    return this.list()
      .map((row) => `${row.kind}:${row.pattern}`)
      .join('\n');
  }

  importText(text: string): { added: number } {
    let added = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const split = line.includes(':') ? line.indexOf(':') : -1;
      const kind = (split >= 0 ? line.slice(0, split) : 'contains').trim() as BannedKind;
      const pattern = (split >= 0 ? line.slice(split + 1) : line).trim();
      if (kind !== 'exact' && kind !== 'contains') continue;
      if (!pattern) continue;
      this.add(kind, pattern);
      added += 1;
    }
    return { added };
  }

  flagged(nickname: string): boolean {
    return this.match(nickname) != null;
  }

  assertAllowed(nickname: string, actor?: string | null): void {
    const hit = this.match(nickname);
    if (!hit) return;
    this.audit.write(actor ?? null, 'name.blocked', { kind: hit.kind, id: hit.id });
    throw new HttpError(400, 'NAME_BANNED', NAME_BLOCKED);
  }

  private match(nickname: string): { id: number; kind: BannedKind } | null {
    for (const row of this.list()) {
      if (nameMatches(nickname, row.kind, row.pattern)) return { id: row.id, kind: row.kind };
    }
    return null;
  }
}
