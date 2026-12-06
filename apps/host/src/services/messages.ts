import type { I18nMap } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';
import type { NotificationService } from './notifications.js';
import { currentParty } from './party.js';
import { RateLimit } from '../util/rate-limit.js';
import type { SettingsService } from './settings.js';

export class MessageService {
  private readonly limits = new RateLimit();

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
    private readonly notifications: NotificationService,
  ) {}

  private partyId(): string {
    const party = currentParty(this.db);
    if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
    return party.id;
  }

  threadFor(userId: string) {
    const partyId = this.partyId();
    const thread = this.ensure(partyId, userId);
    const messages = this.db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id').all(thread.id);
    return { thread, messages };
  }

  postGuest(userId: string, kind: string, body: string): number {
    const blocked = this.db.prepare('SELECT messaging_blocked FROM users WHERE id = ?').get(userId) as
      | { messaging_blocked: number }
      | undefined;
    if (blocked?.messaging_blocked) throw new HttpError(403, 'FORBIDDEN', 'Messaging is blocked');
    const max = this.settings.get('message_max_len');
    if (body.length > max) throw new HttpError(400, 'VALIDATION', 'Message is too long');
    const slot = this.limits.allow(`msg:${userId}`, 6, 60_000);
    if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Slow down');
    const partyId = this.partyId();
    const table = this.db
      .prepare(
        `SELECT table_session_id FROM table_members WHERE user_id = ? AND status = 'approved' LIMIT 1`,
      )
      .get(userId) as { table_session_id: number } | undefined;
    const thread = this.ensure(partyId, userId, table?.table_session_id);
    const info = this.db
      .prepare(
        `INSERT INTO messages(thread_id, sender_type, sender_user_id, kind, body, created_at) VALUES (?, 'guest', ?, ?, ?, ?)`,
      )
      .run(thread.id, userId, kind || 'text', body, Date.now());
    this.db
      .prepare(`UPDATE threads SET status = 'open', last_message_at = ?, table_session_id = ? WHERE id = ?`)
      .run(Date.now(), table?.table_session_id ?? thread.table_session_id, thread.id);
    const id = Number(info.lastInsertRowid);
    this.notifications.emit('message.new', 'attention', { threadId: thread.id, messageId: id }, table?.table_session_id, userId);
    this.hub.broadcast({ type: 'message.created', threadId: thread.id, messageId: id, userId }, 'staff');
    this.hub.send(userId, { type: 'message.created', threadId: thread.id, messageId: id, userId });
    return id;
  }

  postStaff(threadId: number, staffId: string, body: string): number {
    const info = this.db
      .prepare(
        `INSERT INTO messages(thread_id, sender_type, sender_staff_id, kind, body, created_at) VALUES (?, 'staff', ?, 'text', ?, ?)`,
      )
      .run(threadId, staffId, body, Date.now());
    this.db.prepare('UPDATE threads SET last_message_at = ? WHERE id = ?').run(Date.now(), threadId);
    const thread = this.db.prepare('SELECT user_id FROM threads WHERE id = ?').get(threadId) as { user_id: string };
    const id = Number(info.lastInsertRowid);
    this.hub.send(thread.user_id, { type: 'message.created', threadId, messageId: id, userId: thread.user_id });
    this.hub.broadcast({ type: 'thread.updated', threadId }, 'staff');
    return id;
  }

  listThreads(status?: string) {
    const partyId = this.partyId();
    return this.db
      .prepare(
        `SELECT t.*, u.nickname FROM threads t JOIN users u ON u.id = t.user_id
         WHERE t.party_id = ? AND (? IS NULL OR t.status = ?) ORDER BY t.last_message_at DESC`,
      )
      .all(partyId, status ?? null, status ?? null);
  }

  messages(threadId: number) {
    this.db
      .prepare(`UPDATE messages SET staff_seen_at = ?, staff_seen_by = coalesce(staff_seen_by, 'staff') WHERE thread_id = ? AND staff_seen_at IS NULL`)
      .run(Date.now(), threadId);
    return this.db.prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY id').all(threadId);
  }

  setHandled(threadId: number, staffId: string, handled: boolean): void {
    this.db
      .prepare(`UPDATE threads SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?`)
      .run(handled ? 'handled' : 'open', handled ? staffId : null, handled ? Date.now() : null, threadId);
    this.hub.broadcast({ type: 'thread.updated', threadId }, 'staff');
  }

  announce(text: I18nMap, expiresAt: number | undefined, staffId: string): number {
    const partyId = this.partyId();
    const info = this.db
      .prepare(`INSERT INTO announcements(party_id, text_i18n, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
      .run(partyId, JSON.stringify(text), staffId, Date.now(), expiresAt ?? null);
    this.hub.broadcast({ type: 'announcement.updated' });
    return Number(info.lastInsertRowid);
  }

  activeAnnouncements() {
    const party = currentParty(this.db);
    if (!party) return [];
    return this.db
      .prepare(
        `SELECT * FROM announcements WHERE party_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC`,
      )
      .all(party.id, Date.now());
  }

  deleteAnnouncement(id: number): void {
    this.db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
    this.hub.broadcast({ type: 'announcement.updated' });
  }

  canned() {
    return this.db.prepare('SELECT * FROM canned_replies ORDER BY sort, id').all();
  }

  saveCanned(text: I18nMap, sort = 0): number {
    const info = this.db.prepare('INSERT INTO canned_replies(text_i18n, sort) VALUES (?, ?)').run(JSON.stringify(text), sort);
    return Number(info.lastInsertRowid);
  }

  guestSeen(userId: string): void {
    const party = currentParty(this.db);
    if (!party) return;
    const thread = this.db.prepare('SELECT id FROM threads WHERE party_id = ? AND user_id = ?').get(party.id, userId) as
      | { id: number }
      | undefined;
    if (!thread) return;
    this.db.prepare('UPDATE messages SET guest_seen_at = ? WHERE thread_id = ? AND sender_type = ? AND guest_seen_at IS NULL').run(Date.now(), thread.id, 'staff');
  }

  private ensure(partyId: string, userId: string, tableSessionId?: number) {
    const existing = this.db.prepare('SELECT * FROM threads WHERE party_id = ? AND user_id = ?').get(partyId, userId) as
      | { id: number; table_session_id: number | null }
      | undefined;
    if (existing) return existing;
    const info = this.db
      .prepare(
        `INSERT INTO threads(party_id, user_id, table_session_id, status, last_message_at) VALUES (?, ?, ?, 'open', ?)`,
      )
      .run(partyId, userId, tableSessionId ?? null, Date.now());
    return { id: Number(info.lastInsertRowid), table_session_id: tableSessionId ?? null };
  }
}
