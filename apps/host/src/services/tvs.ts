import crypto from 'node:crypto';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface TvRow {
  id: string;
  name: string | null;
  pairing_code: string;
  screen: string;
  last_seen: number;
  user_agent: string | null;
  ip: string | null;
  created_at: number;
  show_names: number;
}

export interface TvAnnounce {
  text: string;
  until: number;
  image?: string | null;
}

export class TvService {
  private readonly announces = new Map<string, TvAnnounce>();

  constructor(
    private readonly db: DB,
    private readonly hub: LiveHub,
  ) {}

  upsert(input: { id: string; name?: string; userAgent?: string; ip?: string }): TvRow {
    const id = input.id.trim();
    if (!id) throw new HttpError(400, 'VALIDATION', 'tvId is required');
    const now = Date.now();
    const existing = this.row(id);
    const name = input.name?.trim() || existing?.name || null;
    if (existing) {
      this.db
        .prepare(
          `UPDATE tv_devices SET name = ?, last_seen = ?, user_agent = ?, ip = ? WHERE id = ?`,
        )
        .run(name, now, input.userAgent ?? existing.user_agent, input.ip ?? existing.ip, id);
      return this.row(id)!;
    }
    this.db
      .prepare(
        `INSERT INTO tv_devices(id, name, pairing_code, screen, last_seen, user_agent, ip, created_at)
         VALUES (?, ?, ?, 'mixed', ?, ?, ?, ?)`,
      )
      .run(id, name, this.uniqueCode(), now, input.userAgent ?? null, input.ip ?? null, now);
    return this.row(id)!;
  }

  touch(id: string, ip?: string): void {
    this.db
      .prepare(`UPDATE tv_devices SET last_seen = ?, ip = coalesce(?, ip) WHERE id = ?`)
      .run(Date.now(), ip ?? null, id);
  }

  list() {
    const online = this.hub.onlineTvIds();
    const rows = this.db.prepare('SELECT * FROM tv_devices ORDER BY created_at').all() as TvRow[];
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      code: row.pairing_code,
      screen: row.screen,
      lastSeen: row.last_seen,
      ip: row.ip,
      online: online.has(row.id),
      announce: this.currentAnnounce(row.id),
      showNames: row.show_names !== 0,
    }));
  }

  patch(id: string, fields: { name?: string; screen?: string; showNames?: boolean }): TvRow {
    const row = this.require(id);
    const name = fields.name === undefined ? row.name : fields.name.trim() || null;
    const screen = fields.screen === undefined ? row.screen : normaliseScreen(fields.screen);
    const showNames = fields.showNames === undefined ? row.show_names : fields.showNames ? 1 : 0;
    this.db.prepare('UPDATE tv_devices SET name = ?, screen = ?, show_names = ? WHERE id = ?').run(name, screen, showNames, id);
    if (fields.screen !== undefined) {
      this.hub.sendToTv(id, { type: 'tv.screen', screen });
    }
    return this.row(id)!;
  }

  announce(id: string | 'all', input: { text: string; durationS: number; image?: string | null }): TvAnnounce {
    const text = input.text.trim();
    if (!text) throw new HttpError(400, 'VALIDATION', 'Announcement text is required');
    const duration = Math.min(600, Math.max(3, Math.floor(input.durationS)));
    const payload: TvAnnounce = { text, until: Date.now() + duration * 1000, image: input.image ?? null };
    const ids = id === 'all' ? (this.db.prepare('SELECT id FROM tv_devices').all() as { id: string }[]).map((row) => row.id) : [this.require(id).id];
    for (const tvId of ids) {
      this.announces.set(tvId, payload);
      this.hub.sendToTv(tvId, { type: 'tv.announce', text: payload.text, until: payload.until, image: payload.image });
    }
    return payload;
  }

  forget(id: string): void {
    this.require(id);
    this.db.prepare('DELETE FROM tv_devices WHERE id = ?').run(id);
    this.announces.delete(id);
  }

  screenOf(id: string | undefined): string | undefined {
    if (!id) return undefined;
    return this.row(id)?.screen;
  }

  private currentAnnounce(id: string): TvAnnounce | null {
    const item = this.announces.get(id);
    if (!item) return null;
    if (item.until <= Date.now()) {
      this.announces.delete(id);
      return null;
    }
    return item;
  }

  private row(id: string): TvRow | undefined {
    return this.db.prepare('SELECT * FROM tv_devices WHERE id = ?').get(id) as TvRow | undefined;
  }

  private require(id: string): TvRow {
    const row = this.row(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'TV not found');
    return row;
  }

  private uniqueCode(): string {
    for (let i = 0; i < 20; i += 1) {
      let code = '';
      const bytes = crypto.randomBytes(4);
      for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
      const taken = this.db.prepare('SELECT 1 FROM tv_devices WHERE pairing_code = ?').get(code);
      if (!taken) return code;
    }
    throw new HttpError(500, 'INTERNAL', 'Could not make a TV code');
  }
}

export function normaliseScreen(value: string): string {
  const trimmed = value.trim();
  if (trimmed === 'queue' || trimmed === 'menu' || trimmed === 'sponsors' || trimmed === 'mixed' || trimmed === 'names') return trimmed;
  const promo = /^promo:(\d+)$/.exec(trimmed);
  if (promo) return trimmed;
  throw new HttpError(400, 'VALIDATION', 'Unknown TV screen');
}
