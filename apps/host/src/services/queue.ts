import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';
import type { LibraryService, TrackRow } from './library.js';
import { presentTrack } from './library.js';
import type { SettingsService } from './settings.js';

export interface QueueActor {
  isAdmin: boolean;
  userId: string | null;
}

export interface QueueItemRow {
  id: number;
  party_id: string;
  track_id: number;
  user_id: string | null;
  added_by_admin: number;
  sort_key: number;
  status: string;
  added_at: number;
  started_at: number | null;
  ended_at: number | null;
  position_ms: number;
  nickname: string | null;
}

export class QueueService {
  partyId = '';
  hostUserId = '';
  private player: {
    playItem: (itemId: number) => Promise<void>;
    idle: () => Promise<void>;
  } | null = null;

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly library: LibraryService,
    private readonly hub: LiveHub,
  ) {
    this.ensureParty();
  }

  attachPlayer(player: { playItem: (itemId: number) => Promise<void>; idle: () => Promise<void> }): void {
    this.player = player;
  }

  private ensureParty(): void {
    const existing = this.db.prepare(`SELECT id FROM parties WHERE status = 'active' ORDER BY created_at LIMIT 1`).get() as
      | { id: string }
      | undefined;
    if (existing) {
      this.partyId = existing.id;
    } else {
      this.partyId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO parties(id, name, join_token, status, created_at) VALUES (?, 'Party', ?, 'active', ?)`,
        )
        .run(this.partyId, randomBytes(16).toString('hex'), Date.now());
    }
    const host = this.db.prepare(`SELECT id FROM users WHERE nickname = 'Host' LIMIT 1`).get() as { id: string } | undefined;
    if (host) {
      this.hostUserId = host.id;
      return;
    }
    this.hostUserId = crypto.randomUUID();
    const tokenHash = createHash('sha256').update(randomBytes(32)).digest('hex');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO users(id, nickname, token_hash, created_at, last_seen_at) VALUES (?, 'Host', ?, ?, ?)`,
      )
      .run(this.hostUserId, tokenHash, now, now);
  }

  rev(): number {
    return Number(this.settings.raw('queue_rev') ?? 0) || 0;
  }

  private bump(): number {
    const next = this.rev() + 1;
    this.settings.setRaw('queue_rev', next);
    return next;
  }

  list(): { rev: number; nowPlaying: ReturnType<typeof presentItem> | null; items: ReturnType<typeof presentItem>[] } {
    const rows = this.items(`status IN ('queued', 'playing')`);
    const now = rows.find((row) => row.status === 'playing') ?? null;
    const waiting = rows.filter((row) => row.status === 'queued');
    return {
      rev: this.rev(),
      nowPlaying: now ? presentItem(now, this.library.getTrack(now.track_id)) : null,
      items: waiting.map((row) => presentItem(row, this.library.getTrack(row.track_id))),
    };
  }

  private insertQueued(actor: QueueActor, trackId: number, userId: string): number {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const maxRow = this.db
        .prepare(
          `SELECT coalesce(max(sort_key), 0) AS maxKey FROM queue_items WHERE party_id = ? AND status IN ('queued', 'playing')`,
        )
        .get(this.partyId) as { maxKey: number };
      const info = this.db
        .prepare(
          `INSERT INTO queue_items(party_id, track_id, user_id, added_by_admin, sort_key, status, added_at)
           VALUES (?, ?, ?, ?, ?, 'queued', ?)`,
        )
        .run(this.partyId, trackId, userId, actor.isAdmin ? 1 : 0, maxRow.maxKey + 1, Date.now());
      this.db.exec('COMMIT');
      return Number(info.lastInsertRowid);
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already closed */
      }
      throw error;
    }
  }

  private items(where: string): QueueItemRow[] {
    return this.db
      .prepare(
        `SELECT q.*, u.nickname AS nickname
         FROM queue_items q LEFT JOIN users u ON u.id = q.user_id
         WHERE q.party_id = ? AND ${where}
         ORDER BY q.sort_key, q.id`,
      )
      .all(this.partyId) as QueueItemRow[];
  }

  async add(actor: QueueActor, trackId: number): Promise<QueueItemRow> {
    const track = this.library.getTrack(trackId);
    if (!track || track.missing) throw new HttpError(404, 'NOT_FOUND', 'Track not found');
    const userId = actor.userId || this.hostUserId;
    const createdId = this.insertQueued(actor, trackId, userId);
    const playing = this.current();
    if (!playing) await this.player?.playItem(createdId);
    this.publish();
    const row = this.byId(createdId);
    if (!row) throw new HttpError(500, 'INTERNAL', 'Queue item disappeared');
    return row;
  }

  remove(itemId: number): void {
    const row = this.byId(itemId);
    if (!row || row.party_id !== this.partyId) throw new HttpError(404, 'NOT_FOUND', 'Queue item not found');
    if (row.status === 'playing') {
      this.db
        .prepare(`UPDATE queue_items SET status = 'removed', ended_at = ? WHERE id = ?`)
        .run(Date.now(), itemId);
      void this.player?.playItem(this.nextQueuedId() ?? 0);
    } else if (row.status === 'queued') {
      this.db
        .prepare(`UPDATE queue_items SET status = 'removed', ended_at = ? WHERE id = ?`)
        .run(Date.now(), itemId);
    }
    this.publish();
  }

  move(itemId: number, afterItemId: number | null): void {
    const row = this.byId(itemId);
    if (!row || row.status !== 'queued') throw new HttpError(409, 'CONFLICT', 'Only waiting songs can be reordered');
    const waiting = this.items(`status = 'queued'`);
    let key: number;
    if (afterItemId == null) {
      const first = waiting.find((item) => item.id !== itemId);
      key = first ? first.sort_key - 1 : 1;
    } else {
      const after = waiting.find((item) => item.id === afterItemId);
      if (!after) throw new HttpError(404, 'NOT_FOUND', 'afterItemId is not waiting');
      const later = waiting.find((item) => item.sort_key > after.sort_key && item.id !== itemId);
      if (!later) key = after.sort_key + 1;
      else {
        const gap = later.sort_key - after.sort_key;
        if (gap < 1e-6) {
          this.renumber(waiting);
          return this.move(itemId, afterItemId);
        }
        key = after.sort_key + gap / 2;
      }
    }
    this.db.prepare('UPDATE queue_items SET sort_key = ? WHERE id = ?').run(key, itemId);
    this.publish();
  }

  private renumber(waiting: QueueItemRow[]): void {
    const ordered = [...waiting].sort((a, b) => a.sort_key - b.sort_key || a.id - b.id);
    const update = this.db.prepare('UPDATE queue_items SET sort_key = ? WHERE id = ?');
    const run = this.db.transaction(() => {
      ordered.forEach((item, index) => update.run((index + 1) * 10, item.id));
    });
    run();
  }

  markPlayed(itemId: number, completed: boolean): void {
    const row = this.byId(itemId);
    if (!row) return;
    const status = completed ? 'played' : 'skipped';
    this.db
      .prepare(`UPDATE queue_items SET status = ?, ended_at = ? WHERE id = ? AND status = 'playing'`)
      .run(status, Date.now(), itemId);
    this.db
      .prepare(
        `INSERT INTO play_history(party_id, track_id, user_id, played_at, completed) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(row.party_id, row.track_id, row.user_id, Date.now(), completed ? 1 : 0);
  }

  markMissing(trackId: number): void {
    this.db.prepare('UPDATE tracks SET missing = 1 WHERE id = ?').run(trackId);
  }

  current(): QueueItemRow | undefined {
    return this.db
      .prepare(
        `SELECT q.*, u.nickname AS nickname FROM queue_items q LEFT JOIN users u ON u.id = q.user_id
         WHERE q.party_id = ? AND q.status = 'playing' LIMIT 1`,
      )
      .get(this.partyId) as QueueItemRow | undefined;
  }

  nextQueuedId(): number | null {
    const row = this.db
      .prepare(
        `SELECT id FROM queue_items WHERE party_id = ? AND status = 'queued' ORDER BY sort_key, id LIMIT 1`,
      )
      .get(this.partyId) as { id: number } | undefined;
    return row?.id ?? null;
  }

  byId(id: number): QueueItemRow | undefined {
    return this.db
      .prepare(
        `SELECT q.*, u.nickname AS nickname FROM queue_items q LEFT JOIN users u ON u.id = q.user_id WHERE q.id = ?`,
      )
      .get(id) as QueueItemRow | undefined;
  }

  savePosition(itemId: number, positionMs: number): void {
    this.db.prepare('UPDATE queue_items SET position_ms = ? WHERE id = ?').run(Math.max(0, Math.round(positionMs)), itemId);
  }

  startItem(itemId: number): QueueItemRow | undefined {
    this.db
      .prepare(`UPDATE queue_items SET status = 'playing', started_at = coalesce(started_at, ?) WHERE id = ?`)
      .run(Date.now(), itemId);
    return this.byId(itemId);
  }

  publish(): number {
    const rev = this.bump();
    const view = this.list();
    this.hub.broadcast({ type: 'queue.updated', rev, items: view.items, nowPlaying: view.nowPlaying });
    return rev;
  }

  absolutePath(track: TrackRow): string | null {
    const root = this.library.listRoots().find((item) => item.id === track.root_id);
    if (!root) return null;
    return path.join(root.path, ...track.rel_path.split('/'));
  }

  trackFile(itemId: number): { file: string; durationMs: number | null; trackId: number } | null {
    const row = this.byId(itemId);
    if (!row) return null;
    const track = this.library.getTrack(row.track_id);
    if (!track) return null;
    const file = this.absolutePath(track);
    if (!file) return null;
    return { file, durationMs: track.duration_ms, trackId: track.id };
  }
}

function presentItem(row: QueueItemRow, track: TrackRow | undefined) {
  return {
    id: row.id,
    track: track
      ? presentTrack(track)
      : {
          id: row.track_id,
          title: 'Missing track',
          artist: '',
          album: '',
          durationMs: null,
          artHash: null,
          rootId: 0,
          relDir: '',
          relPath: '',
          codec: null,
          browserPlayable: false,
        },
    addedBy: { id: row.user_id, nickname: row.nickname },
    addedByAdmin: row.added_by_admin === 1,
    auto: false,
    status: row.status as 'queued' | 'playing' | 'played' | 'skipped' | 'removed',
    sortKey: row.sort_key,
  };
}

export { presentItem };
