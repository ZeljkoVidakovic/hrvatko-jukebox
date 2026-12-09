import { ADMIN_SESSION_MS } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { hashPassword, newSecret, sha256, verifyPassword } from '../util/hash.js';
import { isLoopback } from '../util/ip.js';
import { RateLimit } from '../util/rate-limit.js';
import type { AuditLog } from './audit.js';
import type { StaffRole } from './permissions.js';

export interface StaffRow {
  id: string;
  display_name: string;
  role: StaffRole;
  secret_hash: string;
  active: number;
  failed_attempts: number;
  locked_until: number | null;
  last_login_at: number | null;
  created_by: string | null;
  created_at: number;
}

const LOCK_MS = 5 * 60 * 1000;

export function assertStaffSecret(role: StaffRole, secret: string): void {
  if (role === 'owner') {
    if (secret.length < 8) throw new HttpError(400, 'VALIDATION', 'Owner password must be at least 8 characters');
    return;
  }
  if (!/^\d{4,8}$/.test(secret)) {
    throw new HttpError(400, 'PIN_WEAK', 'PIN must be 4 to 8 digits');
  }
  if (/^(\d)\1+$/.test(secret)) throw new HttpError(400, 'PIN_WEAK', 'PIN is too easy to guess');
  const rising = '0123456789';
  const falling = '9876543210';
  if (rising.includes(secret) || falling.includes(secret)) {
    throw new HttpError(400, 'PIN_WEAK', 'PIN is too easy to guess');
  }
}

/** Copy the v1 admin password into the single owner row. The settings hash stays so v1 login keeps working. */
export function ensureOwner(db: DB, secretHash: string | null): string | null {
  const existing = db.prepare(`SELECT id FROM staff WHERE role = 'owner' AND active = 1`).get() as
    | { id: string }
    | undefined;
  if (existing) {
    if (secretHash) db.prepare('UPDATE staff SET secret_hash = ? WHERE id = ?').run(secretHash, existing.id);
    return existing.id;
  }
  if (!secretHash) return null;
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO staff(id, display_name, role, secret_hash, active, created_at) VALUES (?, 'Owner', 'owner', ?, 1, ?)`,
  ).run(id, secretHash, Date.now());
  return id;
}

export class StaffService {
  private readonly ipLimits = new RateLimit();

  constructor(
    private readonly db: DB,
    private readonly audit: AuditLog,
  ) {}

  ownerId(): string | null {
    const row = this.db.prepare(`SELECT id FROM staff WHERE role = 'owner' AND active = 1`).get() as
      | { id: string }
      | undefined;
    return row?.id ?? null;
  }

  byId(id: string): StaffRow | undefined {
    return this.db.prepare('SELECT * FROM staff WHERE id = ?').get(id) as StaffRow | undefined;
  }

  roster(): { id: string; displayName: string; role: StaffRole }[] {
    return (
      this.db.prepare(`SELECT id, display_name, role FROM staff WHERE active = 1 ORDER BY role, display_name`).all() as {
        id: string;
        display_name: string;
        role: StaffRole;
      }[]
    ).map((row) => ({ id: row.id, displayName: row.display_name, role: row.role }));
  }

  list(): StaffRow[] {
    return this.db.prepare('SELECT * FROM staff ORDER BY role, display_name').all() as StaffRow[];
  }

  login(
    staffId: string,
    secret: string,
    ip: string,
    userAgent: string | undefined,
    deviceLabel: string | undefined,
  ): { token: string; staff: { id: string; name: string; role: StaffRole }; expiresAt: number } {
    const loopback = isLoopback(ip);
    if (!loopback) {
      const local = this.ipLimits.status(`staff-login:${ip}`, 5, LOCK_MS);
      if (!local.ok) {
        throw new HttpError(429, 'RATE_LIMITED', 'Too many login attempts', { retryAfterSec: local.retryAfterSec });
      }
    }
    const staff = this.byId(staffId);
    if (!staff || staff.active !== 1) throw new HttpError(401, 'UNAUTHORIZED', 'Unknown staff account');
    if (staff.role !== 'owner' && staff.locked_until && staff.locked_until > Date.now()) {
      throw new HttpError(429, 'RATE_LIMITED', 'This account is locked', {
        retryAfterSec: Math.ceil((staff.locked_until - Date.now()) / 1000),
      });
    }
    if (!verifyPassword(secret, staff.secret_hash)) {
      if (!loopback) this.ipLimits.fail(`staff-login:${ip}`, LOCK_MS);
      if (staff.role !== 'owner') {
        const fails = staff.failed_attempts + 1;
        const locked = fails >= 5 ? Date.now() + LOCK_MS : null;
        this.db
          .prepare('UPDATE staff SET failed_attempts = ?, locked_until = ? WHERE id = ?')
          .run(locked ? 0 : fails, locked, staff.id);
      }
      this.audit.write(ip, 'staff.login_failed', { staffId }, { actorType: 'staff', actorId: staffId });
      throw new HttpError(401, 'UNAUTHORIZED', 'Wrong PIN or password');
    }
    if ((staff.role === 'admin' || staff.role === 'owner') && !loopback && !this.adminLanAllowed()) {
      throw new HttpError(403, 'FORBIDDEN', 'Admin sign-in is only allowed on this computer');
    }
    const secretToken = newSecret();
    const now = Date.now();
    const expiresAt = now + ADMIN_SESSION_MS;
    this.db
      .prepare('UPDATE staff SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?')
      .run(now, staff.id);
    this.db
      .prepare(
        `INSERT INTO staff_sessions(token_hash, staff_id, device_label, user_agent, last_ip, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(secretToken.hash, staff.id, deviceLabel ?? null, userAgent ?? null, ip, now, now, expiresAt);
    this.audit.write(ip, 'staff.login', { staffId: staff.id, role: staff.role }, { actorType: 'staff', actorId: staff.id });
    return {
      token: secretToken.token,
      staff: { id: staff.id, name: staff.display_name, role: staff.role },
      expiresAt,
    };
  }

  private adminLanAllowed(): boolean {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = 'admin_lan_access'`).get() as
      | { value: string }
      | undefined;
    if (!row) return true;
    return JSON.parse(row.value) !== false;
  }

  logout(token: string | undefined): void {
    if (!token) return;
    this.db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
  }

  fromToken(token: string | undefined): StaffRow | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT s.*, ss.expires_at AS session_expires
         FROM staff_sessions ss JOIN staff s ON s.id = ss.staff_id
         WHERE ss.token_hash = ? AND s.active = 1`,
      )
      .get(sha256(token)) as (StaffRow & { session_expires: number }) | undefined;
    if (!row) return null;
    if (row.session_expires < Date.now()) {
      this.db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(sha256(token));
      return null;
    }
    const expiresAt = Date.now() + ADMIN_SESSION_MS;
    this.db
      .prepare('UPDATE staff_sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?')
      .run(expiresAt, Date.now(), sha256(token));
    return row;
  }

  /** Also open a staff session when the owner uses the v1 admin login. */
  openOwnerSession(tokenHash: string, ip: string, userAgent: string | undefined): void {
    const owner = this.ownerId();
    if (!owner) return;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO staff_sessions(token_hash, staff_id, device_label, user_agent, last_ip, created_at, last_seen_at, expires_at)
         VALUES (?, ?, 'owner-login', ?, ?, ?, ?, ?)
         ON CONFLICT(token_hash) DO UPDATE SET expires_at = excluded.expires_at, last_seen_at = excluded.last_seen_at`,
      )
      .run(tokenHash, owner, userAgent ?? null, ip, now, now, now + ADMIN_SESSION_MS);
  }

  create(actor: ActorRef, input: { displayName: string; role: 'admin' | 'waiter'; secret: string }): StaffRow {
    if (input.role === 'admin' && actor.role !== 'owner' && actor.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Only an admin can create admins');
    }
    assertStaffSecret(input.role, input.secret);
    const id = crypto.randomUUID();
    try {
      this.db
        .prepare(
          `INSERT INTO staff(id, display_name, role, secret_hash, active, created_by, created_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(id, input.displayName.trim(), input.role, hashPassword(input.secret), actor.staffId, Date.now());
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new HttpError(409, 'CONFLICT', 'That name is already used');
      throw error;
    }
    this.audit.write(actor.staffId, 'staff.create', { id, role: input.role }, { actorType: 'staff', actorId: actor.staffId });
    const row = this.byId(id);
    if (!row) throw new HttpError(500, 'INTERNAL', 'Staff row missing');
    return row;
  }

  patch(
    actor: ActorRef,
    id: string,
    patch: { displayName?: string; role?: 'admin' | 'waiter'; active?: boolean },
  ): void {
    const row = this.byId(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Staff not found');
    if (row.role === 'owner' && actor.role !== 'owner') {
      throw new HttpError(403, 'FORBIDDEN', 'Only the owner can change the owner');
    }
    if (row.role === 'owner' && patch.active === false) {
      throw new HttpError(409, 'CONFLICT', 'Transfer ownership before deactivating the owner');
    }
    this.db
      .prepare('UPDATE staff SET display_name = ?, role = ?, active = ? WHERE id = ?')
      .run(patch.displayName?.trim() || row.display_name, patch.role || row.role, patch.active === false ? 0 : patch.active === true ? 1 : row.active, id);
    this.audit.write(actor.staffId, 'staff.patch', { id, patch }, { actorType: 'staff', actorId: actor.staffId });
  }

  resetSecret(actor: ActorRef, id: string, secret: string): void {
    const row = this.byId(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Staff not found');
    if (row.role === 'owner' && actor.role !== 'owner') {
      throw new HttpError(403, 'FORBIDDEN', 'Only the owner can reset the owner secret');
    }
    if (row.role === 'admin' && actor.role !== 'owner' && actor.role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Only an admin can reset that secret');
    }
    assertStaffSecret(row.role, secret);
    this.db
      .prepare('UPDATE staff SET secret_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?')
      .run(hashPassword(secret), id);
    this.db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(id);
    this.audit.write(actor.staffId, 'staff.reset_secret', { id }, { actorType: 'staff', actorId: actor.staffId });
  }

  sessions(): { id: string; staffId: string; displayName: string; deviceLabel: string | null; lastSeenAt: number }[] {
    const rows = this.db
      .prepare(
        `SELECT ss.token_hash AS id, ss.staff_id, s.display_name, ss.device_label, ss.last_seen_at
         FROM staff_sessions ss JOIN staff s ON s.id = ss.staff_id
         WHERE ss.expires_at > ? ORDER BY ss.last_seen_at DESC`,
      )
      .all(Date.now()) as {
      id: string;
      staff_id: string;
      display_name: string;
      device_label: string | null;
      last_seen_at: number;
    }[];
    return rows.map((row) => ({
      id: row.id,
      staffId: row.staff_id,
      displayName: row.display_name,
      deviceLabel: row.device_label,
      lastSeenAt: row.last_seen_at,
    }));
  }

  revokeSession(id: string): void {
    this.db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').run(id);
  }

  transferOwnership(actor: ActorRef, staffId: string): void {
    if (actor.role !== 'owner' || !actor.staffId) throw new HttpError(403, 'FORBIDDEN', 'Owner only');
    const next = this.byId(staffId);
    if (!next || next.active !== 1) throw new HttpError(404, 'NOT_FOUND', 'Staff not found');
    if (next.id === actor.staffId) return;
    const run = this.db.transaction(() => {
      this.db.prepare(`UPDATE staff SET role = 'admin' WHERE id = ?`).run(actor.staffId);
      this.db.prepare(`UPDATE staff SET role = 'owner' WHERE id = ?`).run(next.id);
    });
    run();
    this.audit.write(actor.staffId, 'staff.transfer', { to: next.id }, { actorType: 'owner', actorId: actor.staffId });
  }
}

interface ActorRef {
  staffId: string | null;
  role: StaffRole | 'guest';
}
