import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { ADD_RATE_PER_MINUTE, type QuotaView } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { RateLimit } from '../util/rate-limit.js';
import { fairSortKey } from './fair.js';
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
  auto: number;
  paid_token: number;
  nickname: string | null;
}

export class QueueService {
  partyId = '';
  hostUserId = '';
  private player: {
    playItem: (itemId: number) => Promise<void>;
    idle: () => Promise<void>;
    syncPrefetch?: () => Promise<void>;
  } | null = null;
  private radioFill: { stop: () => Promise<void>; playFavourite: () => Promise<boolean> } | null = null;
  private readonly addLimits = new RateLimit();
  private tokenGate: {
    enabled: () => boolean;
    balance: (userId: string) => number;
    maxPaidPending: () => number;
    paidPending: (userId: string) => number;
    priority: () => 'none' | 'bump';
    spend: (userId: string, itemId: number) => void;
    refund: (userId: string, itemId: number, note: string) => void;
  } | null = null;

  attachTokens(gate: NonNullable<QueueService['tokenGate']>): void {
    this.tokenGate = gate;
  }

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly library: LibraryService,
    private readonly hub: LiveHub,
  ) {
    this.ensureParty();
  }

  attachPlayer(player: {
    playItem: (itemId: number) => Promise<void>;
    idle: () => Promise<void>;
    syncPrefetch?: () => Promise<void>;
  }): void {
    this.player = player;
  }

  attachRadio(radio: NonNullable<QueueService['radioFill']>): void {
    this.radioFill = radio;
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
    const saved = this.settings.raw('host_user_id');
    if (saved) {
      const row = this.db.prepare('SELECT id FROM users WHERE id = ?').get(saved) as { id: string } | undefined;
      if (row) {
        this.hostUserId = row.id;
        return;
      }
    }
    const host = this.db.prepare(`SELECT id FROM users WHERE nickname = 'Host' LIMIT 1`).get() as { id: string } | undefined;
    if (host) {
      this.hostUserId = host.id;
      this.settings.setRaw('host_user_id', host.id);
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
    this.settings.setRaw('host_user_id', this.hostUserId);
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

  private insertQueued(actor: QueueActor, trackId: number, userId: string, auto = false): number {
    this.db.exec('BEGIN IMMEDIATE');
    let paidToken = 0;
    try {
      if (!actor.isAdmin) {
        const banned = this.db.prepare('SELECT banned FROM users WHERE id = ?').get(userId) as
          | { banned: number }
          | undefined;
        if (banned?.banned) throw new HttpError(403, 'BANNED', 'You cannot use this party');
        const limit = this.settings.event('per_user_limit');
        const used = this.usage(userId);
        const balance = this.tokenGate?.balance(userId) ?? 0;
        const tokensOn = this.tokenGate?.enabled() ?? false;
        if (limit != null && used >= limit) {
          const pending = this.tokenGate?.paidPending(userId) ?? 0;
          const maxPending = this.tokenGate?.maxPaidPending() ?? 5;
          if (tokensOn && balance >= 1 && pending < maxPending) {
            paidToken = 1;
          } else if (tokensOn && balance >= 1 && pending >= maxPending) {
            throw new HttpError(409, 'PAID_PENDING_LIMIT', 'Too many paid songs are still waiting', {
              limit,
              used,
              tokenBalance: balance,
            });
          } else {
            throw new HttpError(409, 'LIMIT_REACHED', 'You already have the maximum number of songs waiting', {
              limit,
              used,
              tokenBalance: balance,
              canBuyTokens: tokensOn && this.settings.event('token_price_minor') > 0,
            });
          }
        }
        if (!this.settings.get('allow_duplicates')) {
          const existing = this.db
            .prepare(
              `SELECT u.nickname AS nickname FROM queue_items q
               LEFT JOIN users u ON u.id = q.user_id
               WHERE q.party_id = ? AND q.track_id = ? AND q.status IN ('queued', 'playing')
               LIMIT 1`,
            )
            .get(this.partyId, trackId) as { nickname: string | null } | undefined;
          if (existing) {
            throw new HttpError(409, 'ALREADY_QUEUED', `${existing.nickname || 'Someone'} already has this song`, {
              nickname: existing.nickname,
            });
          }
        }
        const cooldown = this.settings.get('replay_cooldown_min');
        if (cooldown > 0) {
          const since = Date.now() - cooldown * 60_000;
          const recent = this.db
            .prepare(`SELECT played_at FROM play_history WHERE track_id = ? AND played_at >= ? ORDER BY played_at DESC LIMIT 1`)
            .get(trackId, since) as { played_at: number } | undefined;
          if (recent) throw new HttpError(409, 'PLAYED_RECENTLY', 'This song was played recently');
        }
      }
      const waiting = this.db
        .prepare(
          `SELECT user_id, added_by_admin, sort_key, paid_token FROM queue_items
           WHERE party_id = ? AND status = 'queued' ORDER BY sort_key, id`,
        )
        .all(this.partyId) as { user_id: string | null; added_by_admin: number; sort_key: number; paid_token: number }[];
      const bump = paidToken === 1 && this.tokenGate?.priority() === 'bump';
      const pool = bump ? waiting.filter((row) => row.paid_token === paidToken) : waiting;
      const sortKey = bump
        ? this.bumpedKey(waiting, paidToken === 1)
        : this.settings.get('queue_mode') === 'fair'
          ? fairSortKey(
              pool.map((row) => ({
                userId: row.user_id,
                addedByAdmin: row.added_by_admin === 1,
                sortKey: row.sort_key,
              })),
              userId,
              actor.isAdmin,
            )
          : ((this.db
              .prepare(
                `SELECT coalesce(max(sort_key), 0) AS maxKey FROM queue_items WHERE party_id = ? AND status IN ('queued', 'playing')`,
              )
              .get(this.partyId) as { maxKey: number }).maxKey + 1);
      const info = this.db
        .prepare(
          `INSERT INTO queue_items(party_id, track_id, user_id, added_by_admin, sort_key, status, added_at, auto, paid_token)
           VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
        )
        .run(this.partyId, trackId, userId, actor.isAdmin || auto ? 1 : 0, sortKey, Date.now(), auto ? 1 : 0, paidToken);
      const itemId = Number(info.lastInsertRowid);
      if (paidToken === 1) this.tokenGate?.spend(userId, itemId);
      this.db.exec('COMMIT');
      return itemId;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already closed */
      }
      throw error;
    }
  }

  /** Paid songs wait ahead of free songs, still in the order they were bought. */
  private bumpedKey(waiting: { sort_key: number; paid_token: number }[], paid: boolean): number {
    const paidKeys = waiting.filter((row) => row.paid_token === 1).map((row) => row.sort_key);
    const freeKeys = waiting.filter((row) => row.paid_token !== 1).map((row) => row.sort_key);
    if (paid) {
      if (paidKeys.length > 0) return Math.max(...paidKeys) + 0.001;
      if (freeKeys.length > 0) return Math.min(...freeKeys) - 1;
    }
    const max = waiting.reduce((highest, row) => Math.max(highest, row.sort_key), 0);
    return max + 1;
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
    if (!actor.isAdmin) {
      const slot = this.addLimits.allow(`add:${userId}`, ADD_RATE_PER_MINUTE, 60_000);
      if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Slow down', { retryAfterSec: slot.retryAfterSec });
    }
    this.dropAutoItems();
    const createdId = this.insertQueued(actor, trackId, userId);
    if (this.settings.get('player_mode') === 'radio' && this.settings.get('current_station_id')) {
      await this.radioFill?.stop();
    }
    const playing = this.current();
    if (!playing && this.settings.get('player_mode') !== 'radio') await this.player?.playItem(createdId);
    this.publish();
    void this.player?.syncPrefetch?.();
    const row = this.byId(createdId);
    if (!row) throw new HttpError(500, 'INTERNAL', 'Queue item disappeared');
    return row;
  }

  /** Random library track, added as an admin auto item. Stays queued until playback starts it. */
  maybeAutoplay(): number | null {
    if (this.current()) return null;
    if (this.nextQueuedId()) return null;
    if (this.settings.get('player_mode') === 'radio') return null;
    const mode = this.settings.get('autoplay_when_empty');
    if (mode === 'radio') {
      void this.radioFill?.playFavourite();
      return null;
    }
    if (mode !== 'shuffle_library') return null;
    const track = this.library.random(1)[0];
    if (!track) return null;
    return this.insertQueued({ isAdmin: true, userId: null }, track.id, this.hostUserId, true);
  }

  previousTrackId(): number | null {
    const current = this.current();
    const row = this.db
      .prepare(
        `SELECT track_id FROM play_history
         WHERE party_id = ? AND track_id IS NOT NULL AND (? IS NULL OR track_id != ?)
         ORDER BY id DESC LIMIT 1`,
      )
      .get(this.partyId, current?.track_id ?? null, current?.track_id ?? null) as { track_id: number } | undefined;
    return row?.track_id ?? null;
  }

  /** Queue a history track so it can start now. The interrupted song waits at the front. */
  preparePrevious(trackId: number): number {
    const track = this.library.getTrack(trackId);
    if (!track || track.missing) throw new HttpError(404, 'NOT_FOUND', 'Previous track is missing');
    const current = this.current();
    const bounds = this.db
      .prepare(
        `SELECT coalesce(min(sort_key), 1) AS minKey, coalesce(max(sort_key), 0) AS maxKey
         FROM queue_items WHERE party_id = ? AND status IN ('queued', 'playing')`,
      )
      .get(this.partyId) as { minKey: number; maxKey: number };
    if (current) {
      this.db
        .prepare(`UPDATE queue_items SET status = 'queued', sort_key = ?, started_at = NULL WHERE id = ?`)
        .run(bounds.minKey - 1, current.id);
    }
    const sortKey = current ? bounds.minKey - 2 : bounds.maxKey + 1;
    const info = this.db
      .prepare(
        `INSERT INTO queue_items(party_id, track_id, user_id, added_by_admin, sort_key, status, added_at, auto)
         VALUES (?, ?, ?, 1, ?, 'queued', ?, 0)`,
      )
      .run(this.partyId, trackId, this.hostUserId, sortKey, Date.now());
    return Number(info.lastInsertRowid);
  }

  private dropAutoItems(): void {
    const now = Date.now();
    const playing = this.current();
    if (playing?.auto === 1) {
      this.db.prepare(`UPDATE queue_items SET status = 'removed', ended_at = ? WHERE id = ?`).run(now, playing.id);
    }
    this.db
      .prepare(
        `UPDATE queue_items SET status = 'removed', ended_at = ? WHERE party_id = ? AND status = 'queued' AND auto = 1`,
      )
      .run(now, this.partyId);
  }

  removeIfQueued(trackId: number): void {
    const rows = this.db
      .prepare(`SELECT id FROM queue_items WHERE party_id = ? AND track_id = ? AND status = 'queued'`)
      .all(this.partyId, trackId) as { id: number }[];
    for (const row of rows) this.remove(row.id);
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
      if (row.paid_token === 1 && row.user_id) this.tokenGate?.refund(row.user_id, itemId, 'removed');
      if (row.user_id) {
        this.hub.send(row.user_id, {
          type: 'notice',
          level: 'info',
          code: 'YOUR_SONG_REMOVED',
          message: 'Your song was removed by the admin',
        });
      }
    }
    this.publish();
    void this.player?.syncPrefetch?.();
    if (row.user_id) this.pushQuota(row.user_id);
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
    void this.player?.syncPrefetch?.();
  }

  /** Move a waiting song up by one place. One payment, one step. */
  bumpUp(itemId: number): { title: string } {
    const row = this.byId(itemId);
    if (!row || row.party_id !== this.partyId || row.status !== 'queued') {
      throw new HttpError(409, 'CONFLICT', 'Only a waiting song can move up');
    }
    const waiting = this.items(`status = 'queued'`);
    const index = waiting.findIndex((item) => item.id === itemId);
    if (index <= 0) throw new HttpError(409, 'ALREADY_FIRST', 'That song is already next');
    const after = index >= 2 ? waiting[index - 2]!.id : null;
    this.move(itemId, after);
    return { title: this.library.getTrack(row.track_id)?.title || 'Song' };
  }

  private renumber(waiting: QueueItemRow[]): void {
    const ordered = [...waiting].sort((a, b) => a.sort_key - b.sort_key || a.id - b.id);
    const update = this.db.prepare('UPDATE queue_items SET sort_key = ? WHERE id = ?');
    const run = this.db.transaction(() => {
      ordered.forEach((item, index) => update.run((index + 1) * 10, item.id));
    });
    run();
  }

  markPlayed(itemId: number, completed: boolean, reason?: 'skip' | 'error'): void {
    const row = this.byId(itemId);
    if (!row) return;
    const status = completed ? 'played' : 'skipped';
    if (!completed && reason === 'error' && row.paid_token === 1 && row.user_id) {
      this.tokenGate?.refund(row.user_id, itemId, 'error');
    }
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
    this.pushActiveQuotas();
    return rev;
  }

  usage(userId: string): number {
    const row = this.db
      .prepare(
        `SELECT count(*) AS n FROM queue_items
         WHERE party_id = ? AND user_id = ? AND status = 'queued' AND added_by_admin = 0 AND paid_token = 0`,
      )
      .get(this.partyId, userId) as { n: number };
    return row.n;
  }

  quota(userId: string): QuotaView {
    const limit = this.settings.event('per_user_limit');
    const used = this.usage(userId);
    return { limit, used, remaining: limit == null ? null : Math.max(0, limit - used) };
  }

  pushQuota(userId: string): void {
    this.hub.send(userId, { type: 'quota.updated', quota: this.quota(userId) });
  }

  private pushActiveQuotas(): void {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT user_id FROM queue_items WHERE party_id = ? AND status IN ('queued', 'playing') AND user_id IS NOT NULL`,
      )
      .all(this.partyId) as { user_id: string }[];
    for (const row of rows) this.pushQuota(row.user_id);
  }

  rotateJoinToken(): string {
    const token = randomBytes(16).toString('hex');
    this.db.prepare(`UPDATE parties SET join_token = ? WHERE id = ?`).run(token, this.partyId);
    return token;
  }

  endParty(): { joinToken: string } {
    const now = Date.now();
    this.db
      .prepare(`UPDATE queue_items SET status = 'removed', ended_at = ? WHERE party_id = ? AND status = 'queued'`)
      .run(now, this.partyId);
    this.db.prepare(`UPDATE parties SET status = 'ended', ended_at = ? WHERE id = ?`).run(now, this.partyId);
    this.partyId = crypto.randomUUID();
    const token = randomBytes(16).toString('hex');
    this.db
      .prepare(`INSERT INTO parties(id, name, join_token, status, created_at) VALUES (?, 'Party', ?, 'active', ?)`)
      .run(this.partyId, token, now);
    this.publish();
    return { joinToken: token };
  }

  listUsers(): { id: string; nickname: string; banned: boolean; lastSeenAt: number; queued: number; flagged?: boolean }[] {
    return (
      this.db
        .prepare(
          `SELECT u.id, u.nickname, u.banned, u.last_seen_at,
                  (SELECT count(*) FROM queue_items q
                   WHERE q.party_id = ? AND q.user_id = u.id AND q.status = 'queued') AS queued
           FROM users u ORDER BY u.last_seen_at DESC`,
        )
        .all(this.partyId) as { id: string; nickname: string; banned: number; last_seen_at: number; queued: number }[]
    ).map((row) => ({
      id: row.id,
      nickname: row.nickname,
      banned: row.banned === 1,
      lastSeenAt: row.last_seen_at,
      queued: row.queued,
    }));
  }

  setBanned(userId: string, banned: boolean): void {
    this.db.prepare('UPDATE users SET banned = ? WHERE id = ?').run(banned ? 1 : 0, userId);
  }

  renameUser(userId: string, nickname: string): void {
    this.db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(nickname, userId);
    this.hub.send(userId, { type: 'user.renamed', nickname });
    this.hub.broadcast({ type: 'users.updated' });
    this.hub.broadcast({ type: 'tv.names', names: this.approvedNicknames() });
  }

  publishNames(): void {
    this.hub.broadcast({ type: 'tv.names', names: this.approvedNicknames() });
  }

  approvedNicknames(): string[] {
    const party = this.partyId;
    const rows = this.db
      .prepare(
        `SELECT u.nickname FROM users u
         LEFT JOIN party_members pm ON pm.user_id = u.id AND pm.party_id = ?
         WHERE coalesce(pm.status, 'approved') = 'approved' AND u.banned = 0
         ORDER BY u.nickname COLLATE NOCASE`,
      )
      .all(party) as { nickname: string }[];
    return rows.map((row) => row.nickname);
  }

  clearUserQueue(userId: string): void {
    const rows = this.db
      .prepare(`SELECT id FROM queue_items WHERE party_id = ? AND user_id = ? AND status = 'queued'`)
      .all(this.partyId, userId) as { id: number }[];
    for (const row of rows) this.remove(row.id);
  }

  shuffleWaiting(): void {
    const waiting = this.items(`status = 'queued'`);
    const keys = waiting.map((item) => item.sort_key).sort((a, b) => a - b);
    const order = [...waiting];
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      const current = order[index];
      order[index] = order[swap]!;
      order[swap] = current!;
    }
    const update = this.db.prepare('UPDATE queue_items SET sort_key = ? WHERE id = ?');
    order.forEach((item, index) => update.run(keys[index], item.id));
    this.publish();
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
    auto: row.auto === 1,
    paidToken: row.paid_token === 1,
    status: row.status as 'queued' | 'playing' | 'played' | 'skipped' | 'removed',
    sortKey: row.sort_key,
  };
}

export { presentItem };
