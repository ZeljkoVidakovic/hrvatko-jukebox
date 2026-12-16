import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import type { LiveHub } from './hub.js';
import { currentParty } from './party.js';
import type { Actor } from './permissions.js';
import type { QueueService } from './queue.js';
import type { SettingsService } from './settings.js';

const PERMANENT = 9_999_999_999_999;
const PENDING_CAP = 50;
const ALLOWED_WHEN_WAITING = new Set(['GET /api/me', 'GET /api/join-status', 'POST /api/join/cancel', 'POST /api/join/retry']);

export class MembershipService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
    private readonly hub: LiveHub,
    private readonly queue: QueueService,
  ) {}

  enroll(userId: string, nickname: string): 'pending' | 'approved' {
    const party = currentParty(this.db);
    if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
    if (party.lifecycle === 'closing' || party.lifecycle === 'closed') {
      throw new HttpError(403, 'EVENT_CLOSING', 'This event is not taking new guests');
    }
    this.assertNotVenueBanned(userId);
    const existing = this.statusOf(party.id, userId);
    if (existing === 'banned') throw new HttpError(403, 'BANNED', 'You cannot use this party');
    let status: 'pending' | 'approved' = this.settings.event('join_approval') === 'on' ? 'pending' : 'approved';
    const windowMin = this.settings.get('auto_approve_returning_minutes');
    if (status === 'pending' && windowMin > 0 && this.recentlyApproved(party.id, nickname, windowMin)) {
      status = 'approved';
    }
    const now = Date.now();
    if (status === 'pending') this.trimPending(party.id);
    this.db
      .prepare(
        `INSERT INTO party_members(party_id, user_id, status, requested_at, decided_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(party_id, user_id) DO UPDATE SET status = excluded.status, requested_at = excluded.requested_at`,
      )
      .run(party.id, userId, status, now, status === 'approved' ? now : null);
    if (status === 'pending') this.broadcastApprovals();
    this.queue.publishNames();
    return status;
  }

  canUse(userId: string, method: string, url: string): { ok: true } | { ok: false; code: 'BANNED' | 'NOT_APPROVED' } {
    if (this.venueBanned(userId)) return { ok: false, code: 'BANNED' };
    const party = currentParty(this.db);
    if (!party) return { ok: true };
    const status = this.statusOf(party.id, userId);
    if (status === 'banned') return { ok: false, code: 'BANNED' };
    if (this.settings.event('join_approval') !== 'on') return { ok: true };
    if (!status || status === 'approved') return { ok: true };
    if (ALLOWED_WHEN_WAITING.has(`${method.toUpperCase()} ${url}`)) return { ok: true };
    return { ok: false, code: 'NOT_APPROVED' };
  }

  joinStatus(userId: string): { status: string; reason: string | null } {
    const party = currentParty(this.db);
    if (!party) return { status: 'approved', reason: null };
    const row = this.db
      .prepare('SELECT status, reason FROM party_members WHERE party_id = ? AND user_id = ?')
      .get(party.id, userId) as { status: string; reason: string | null } | undefined;
    return row ?? { status: 'approved', reason: null };
  }

  cancel(userId: string): void {
    const party = currentParty(this.db);
    if (!party) return;
    this.db
      .prepare(
        `UPDATE party_members SET status = 'denied', reason = 'cancelled', decided_at = ? WHERE party_id = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(Date.now(), party.id, userId);
  }

  retry(userId: string): void {
    const party = currentParty(this.db);
    if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
    const row = this.db
      .prepare('SELECT status, deny_count, decided_at, reason FROM party_members WHERE party_id = ? AND user_id = ?')
      .get(party.id, userId) as
      | { status: string; deny_count: number; decided_at: number | null; reason: string | null }
      | undefined;
    if (!row || (row.status !== 'denied' && row.status !== 'kicked')) {
      throw new HttpError(409, 'CONFLICT', 'Nothing to retry');
    }
    if (row.deny_count >= 3) throw new HttpError(403, 'NOT_APPROVED', 'Ask staff to approve you');
    const cancelled = row.reason === 'cancelled';
    if (!cancelled && row.decided_at && Date.now() - row.decided_at < 2 * 60 * 1000) {
      throw new HttpError(429, 'RATE_LIMITED', 'Wait a moment before asking again');
    }
    this.trimPending(party.id);
    this.db
      .prepare(
        `UPDATE party_members SET status = 'pending', requested_at = ?, reason = NULL WHERE party_id = ? AND user_id = ?`,
      )
      .run(Date.now(), party.id, userId);
    this.broadcastApprovals();
  }

  list(status: string | undefined, q: string | undefined) {
    const party = currentParty(this.db);
    if (!party) return [];
    const rows = this.db
      .prepare(
        `SELECT u.id, u.nickname, u.last_seen_at, pm.status, pm.requested_at, pm.reason,
                (SELECT count(*) FROM queue_items q
                 WHERE q.party_id = pm.party_id AND q.user_id = u.id AND q.status = 'queued') AS queued
         FROM party_members pm JOIN users u ON u.id = pm.user_id
         WHERE pm.party_id = ?
         ORDER BY pm.requested_at DESC`,
      )
      .all(party.id) as {
      id: string;
      nickname: string;
      last_seen_at: number;
      status: string;
      requested_at: number;
      reason: string | null;
      queued: number;
    }[];
    return rows
      .filter((row) => (status ? row.status === status : true))
      .filter((row) => (q ? row.nickname.toLocaleLowerCase('hr').includes(q.toLocaleLowerCase('hr')) : true))
      .map((row) => ({
        id: row.id,
        nickname: row.nickname,
        status: row.status,
        lastSeenAt: row.last_seen_at,
        requestedAt: row.requested_at,
        reason: row.reason,
        queued: row.queued,
      }));
  }

  decide(actor: Actor, userId: string, action: 'approve' | 'deny' | 'kick', reason?: string): void {
    const party = currentParty(this.db);
    if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
    const row = this.member(party.id, userId);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Guest not found');
    const now = Date.now();
    if (action === 'approve') {
      this.db
        .prepare(
          `UPDATE party_members SET status = 'approved', decided_at = ?, decided_by = ?, reason = NULL WHERE party_id = ? AND user_id = ?`,
        )
        .run(now, actor.staffId, party.id, userId);
      this.hub.send(userId, { type: 'membership.updated', status: 'approved' });
      this.hub.notifyMembership(userId, 'approved');
    } else if (action === 'deny') {
      this.db
        .prepare(
          `UPDATE party_members SET status = 'denied', decided_at = ?, decided_by = ?, reason = ?, deny_count = deny_count + 1
           WHERE party_id = ? AND user_id = ?`,
        )
        .run(now, actor.staffId, reason ?? null, party.id, userId);
      this.hub.send(userId, { type: 'membership.updated', status: 'denied', reason });
      this.hub.notifyMembership(userId, 'denied');
    } else {
      this.db
        .prepare(
          `UPDATE party_members SET status = 'kicked', decided_at = ?, decided_by = ?, reason = ? WHERE party_id = ? AND user_id = ?`,
        )
        .run(now, actor.staffId, reason ?? null, party.id, userId);
      if (this.settings.get('kick_removes_queue')) this.queue.clearUserQueue(userId);
      this.hub.send(userId, { type: 'membership.updated', status: 'kicked', reason });
      this.hub.notifyMembership(userId, 'kicked');
    }
    this.audit.write(actor.staffId, `member.${action}`, { userId, reason }, { actorType: 'staff', actorId: actor.staffId });
    this.hub.broadcast({ type: 'members.updated' }, 'staff');
    this.broadcastApprovals();
    this.queue.publishNames();
  }

  approveAll(actor: Actor): number {
    const party = currentParty(this.db);
    if (!party) return 0;
    const rows = this.db
      .prepare(`SELECT user_id FROM party_members WHERE party_id = ? AND status = 'pending'`)
      .all(party.id) as { user_id: string }[];
    for (const row of rows) this.decide(actor, row.user_id, 'approve');
    return rows.length;
  }

  ban(actor: Actor, userId: string, reason: string, until: number | undefined, venueWide: boolean | undefined): void {
    const party = currentParty(this.db);
    const bannedUntil = until ?? (venueWide === false ? null : PERMANENT);
    if (venueWide !== false && bannedUntil) {
      this.db
        .prepare('UPDATE users SET banned = 1, banned_until = ?, ban_reason = ? WHERE id = ?')
        .run(bannedUntil, reason, userId);
    } else {
      this.db.prepare('UPDATE users SET banned = 1, ban_reason = ? WHERE id = ?').run(reason, userId);
    }
    if (party) {
      this.db
        .prepare(
          `INSERT INTO party_members(party_id, user_id, status, requested_at, decided_at, decided_by, reason)
           VALUES (?, ?, 'banned', ?, ?, ?, ?)
           ON CONFLICT(party_id, user_id) DO UPDATE SET status = 'banned', decided_at = excluded.decided_at, decided_by = excluded.decided_by, reason = excluded.reason`,
        )
        .run(party.id, userId, Date.now(), Date.now(), actor.staffId, reason);
    }
    this.queue.clearUserQueue(userId);
    this.hub.send(userId, { type: 'membership.updated', status: 'banned', reason });
    this.hub.notifyMembership(userId, 'banned');
    this.audit.write(actor.staffId, 'member.ban', { userId, reason, until: bannedUntil }, { actorType: 'staff', actorId: actor.staffId });
  }

  unban(actor: Actor, userId: string): void {
    this.db
      .prepare('UPDATE users SET banned = 0, banned_until = NULL, ban_reason = NULL WHERE id = ?')
      .run(userId);
    const party = currentParty(this.db);
    if (party) {
      this.db
        .prepare(`UPDATE party_members SET status = 'approved', reason = NULL WHERE party_id = ? AND user_id = ?`)
        .run(party.id, userId);
    }
    this.audit.write(actor.staffId, 'member.unban', { userId }, { actorType: 'staff', actorId: actor.staffId });
  }

  setMessageBlock(userId: string, blocked: boolean): void {
    this.db.prepare('UPDATE users SET messaging_blocked = ? WHERE id = ?').run(blocked ? 1 : 0, userId);
  }

  private statusOf(partyId: string, userId: string): string | null {
    const row = this.db
      .prepare('SELECT status FROM party_members WHERE party_id = ? AND user_id = ?')
      .get(partyId, userId) as { status: string } | undefined;
    return row?.status ?? null;
  }

  private member(partyId: string, userId: string) {
    return this.db.prepare('SELECT * FROM party_members WHERE party_id = ? AND user_id = ?').get(partyId, userId) as
      | { status: string }
      | undefined;
  }

  private venueBanned(userId: string): boolean {
    const row = this.db.prepare('SELECT banned, banned_until FROM users WHERE id = ?').get(userId) as
      | { banned: number; banned_until: number | null }
      | undefined;
    if (!row) return false;
    if (row.banned_until && row.banned_until > Date.now()) return true;
    return row.banned === 1 && row.banned_until == null;
  }

  private assertNotVenueBanned(userId: string): void {
    if (this.venueBanned(userId)) throw new HttpError(403, 'BANNED', 'You cannot use this party');
  }

  private recentlyApproved(partyId: string, nickname: string, minutes: number): boolean {
    const since = Date.now() - minutes * 60_000;
    const row = this.db
      .prepare(
        `SELECT 1 AS ok FROM party_members pm JOIN users u ON u.id = pm.user_id
         WHERE pm.party_id = ? AND pm.status = 'approved' AND u.nickname = ? COLLATE NOCASE AND pm.decided_at >= ?`,
      )
      .get(partyId, nickname, since);
    return Boolean(row);
  }

  private trimPending(partyId: string): void {
    const count = this.db
      .prepare(`SELECT count(*) AS n FROM party_members WHERE party_id = ? AND status = 'pending'`)
      .get(partyId) as { n: number };
    if (count.n < PENDING_CAP) return;
    const oldest = this.db
      .prepare(
        `SELECT user_id FROM party_members WHERE party_id = ? AND status = 'pending' ORDER BY requested_at LIMIT ?`,
      )
      .all(partyId, count.n - PENDING_CAP + 1) as { user_id: string }[];
    for (const row of oldest) {
      this.db
        .prepare(
          `UPDATE party_members SET status = 'denied', reason = 'queue_full', decided_at = ? WHERE party_id = ? AND user_id = ?`,
        )
        .run(Date.now(), partyId, row.user_id);
      this.hub.send(row.user_id, { type: 'membership.updated', status: 'denied', reason: 'queue_full' });
    }
  }

  private broadcastApprovals(): void {
    const party = currentParty(this.db);
    if (!party) return;
    const row = this.db
      .prepare(`SELECT count(*) AS n FROM party_members WHERE party_id = ? AND status = 'pending'`)
      .get(party.id) as { n: number };
    this.hub.broadcast({ type: 'approvals.updated', eventJoinPending: row.n }, 'staff');
  }
}
