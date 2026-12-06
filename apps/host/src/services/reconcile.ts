import type { DB } from '../db/index.js';
import { ensureOwner } from './staff.js';

/** Bring a Phase 11 database forward: owner staff, ended events, existing guests stay approved. */
export function reconcileV2(db: DB): void {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'admin_password_hash'`).get() as
    | { value: string }
    | undefined;
  let hash: string | null = null;
  if (row) {
    try {
      const parsed = JSON.parse(row.value) as unknown;
      hash = typeof parsed === 'string' ? parsed : null;
    } catch {
      hash = null;
    }
  }
  ensureOwner(db, hash);
  db.prepare(
    `UPDATE users SET banned_until = 9999999999999 WHERE banned = 1 AND (banned_until IS NULL OR banned_until = 0)`,
  ).run();
  db.prepare(
    `UPDATE parties SET lifecycle = 'closed', closed_at = coalesce(closed_at, ended_at, created_at)
     WHERE status = 'ended' AND lifecycle != 'closed'`,
  ).run();
  db.prepare(`UPDATE parties SET started_at = coalesce(started_at, created_at) WHERE started_at IS NULL`).run();
  const party = db.prepare(`SELECT id FROM parties WHERE status = 'active' ORDER BY created_at DESC LIMIT 1`).get() as
    | { id: string }
    | undefined;
  if (!party) return;
  db.prepare(
    `INSERT INTO party_members(party_id, user_id, status, requested_at, decided_at)
     SELECT ?, id, 'approved', created_at, created_at FROM users
     WHERE id NOT IN (SELECT user_id FROM party_members WHERE party_id = ?)`,
  ).run(party.id, party.id);
}
