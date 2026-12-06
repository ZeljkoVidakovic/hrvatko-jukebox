import { ADMIN_SESSION_MS, USER_TOKEN_MS } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { LOGIN_FAILS_PER_IP } from '@hrvatko-jukebox/shared';
import { hashPassword, newSecret, sha256, verifyPassword } from '../util/hash.js';
import { isLoopback } from '../util/ip.js';
import type { AuditLog } from './audit.js';
import type { SettingsService } from './settings.js';

export interface UserRow {
  id: string;
  nickname: string;
  token_hash: string;
  created_at: number;
  last_seen_at: number;
  banned: number;
}

export class AuthService {
  private readonly penalties = new Map<string, { fails: number; until: number }>();

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
  ) {}

  setupRequired(): boolean {
    return !this.settings.raw('admin_password_hash');
  }

  setup(password: string): { joinToken: string } {
    if (!this.setupRequired()) throw new HttpError(409, 'CONFLICT', 'Admin password is already set');
    this.settings.setRaw('admin_password_hash', hashPassword(password));
    this.audit.write(null, 'admin.setup', {});
    return { joinToken: this.joinToken() };
  }

  joinToken(): string {
    const row = this.db.prepare(`SELECT join_token FROM parties WHERE status = 'active' ORDER BY created_at LIMIT 1`).get() as
      | { join_token: string }
      | undefined;
    if (!row) throw new HttpError(500, 'INTERNAL', 'No active party');
    return row.join_token;
  }

  login(password: string, ip: string, userAgent: string | undefined): { adminToken: string; expiresAt: number } {
    const loopback = isLoopback(ip);
    if (!loopback) {
      if (!this.settings.get('admin_lan_access')) {
        throw new HttpError(403, 'FORBIDDEN', 'Admin sign-in is only allowed on this computer');
      }
      const penalty = this.penalties.get(ip);
      if (penalty && penalty.until > Date.now()) {
        throw new HttpError(429, 'RATE_LIMITED', 'Too many login attempts', {
          retryAfterSec: Math.max(1, Math.ceil((penalty.until - Date.now()) / 1000)),
        });
      }
    }
    if (this.setupRequired()) throw new HttpError(409, 'SETUP_REQUIRED', 'Set an admin password on the host first');
    const stored = this.settings.raw('admin_password_hash');
    const ok = stored ? verifyPassword(password, stored) : false;
    if (!ok) {
      if (!loopback) this.noteLoginFailure(ip);
      this.audit.write(ip, 'admin.login_failed', {});
      throw new HttpError(401, 'UNAUTHORIZED', 'Wrong password');
    }
    if (!loopback) this.penalties.delete(ip);
    const secret = newSecret();
    const expiresAt = Date.now() + ADMIN_SESSION_MS;
    this.db
      .prepare(
        `INSERT INTO admin_sessions(token_hash, created_at, expires_at, last_ip, user_agent) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(secret.hash, Date.now(), expiresAt, ip, userAgent ?? null);
    this.audit.write(ip, 'admin.login', {});
    return { adminToken: secret.token, expiresAt };
  }

  logout(token: string | undefined): void {
    if (!token) return;
    this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(sha256(token));
  }

  changePassword(oldPassword: string, newPassword: string): void {
    const stored = this.settings.raw('admin_password_hash');
    if (!stored || !verifyPassword(oldPassword, stored)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Wrong password');
    }
    this.settings.setRaw('admin_password_hash', hashPassword(newPassword));
    this.db.prepare('DELETE FROM admin_sessions').run();
    this.audit.write(null, 'admin.password_changed', {});
  }

  adminFromToken(token: string | undefined): boolean {
    if (!token) return false;
    const row = this.db
      .prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?')
      .get(sha256(token)) as { expires_at: number } | undefined;
    if (!row) return false;
    if (row.expires_at < Date.now()) {
      this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(sha256(token));
      return false;
    }
    const expiresAt = Date.now() + ADMIN_SESSION_MS;
    this.db
      .prepare('UPDATE admin_sessions SET expires_at = ? WHERE token_hash = ?')
      .run(expiresAt, sha256(token));
    return true;
  }

  join(joinToken: string, nickname: string, ip: string | undefined, userAgent: string | undefined): {
    userToken: string;
    user: { id: string; nickname: string };
  } {
    if (this.settings.get('join_locked')) throw new HttpError(403, 'JOIN_LOCKED', 'Joining is locked');
    const party = this.db
      .prepare(`SELECT id FROM parties WHERE status = 'active' AND join_token = ?`)
      .get(joinToken) as { id: string } | undefined;
    if (!party) throw new HttpError(403, 'INVALID_TOKEN', 'That join link is not valid');
    const clean = nickname.trim().slice(0, 24);
    if (!clean) throw new HttpError(400, 'VALIDATION', 'Nickname is required');
    const unique = this.uniqueNickname(clean);
    const secret = newSecret();
    const id = crypto.randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO users(id, nickname, token_hash, created_at, last_seen_at, user_agent, last_ip) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, unique, secret.hash, now, now, userAgent ?? null, ip ?? null);
    return { userToken: secret.token, user: { id, nickname: unique } };
  }

  userFromToken(token: string | undefined): UserRow | null {
    if (!token) return null;
    const row = this.db.prepare('SELECT * FROM users WHERE token_hash = ?').get(sha256(token)) as UserRow | undefined;
    if (!row) return null;
    if (Date.now() - row.created_at > USER_TOKEN_MS) return null;
    this.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), row.id);
    return row;
  }

  changeNickname(userId: string, nickname: string): string {
    const clean = nickname.trim().slice(0, 24);
    if (!clean || clean.toLocaleLowerCase('hr') === 'host') {
      throw new HttpError(400, 'VALIDATION', 'Choose another name');
    }
    const unique = this.uniqueNickname(clean, userId);
    this.db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(unique, userId);
    return unique;
  }

  /** Failures only. Localhost never locks. Back-off grows per IP and does not lock other machines. */
  private noteLoginFailure(ip: string): void {
    const prev = this.penalties.get(ip);
    const fails = (prev?.fails ?? 0) + 1;
    const seconds =
      fails >= LOGIN_FAILS_PER_IP ? Math.min(15 * 60, 15 * 2 ** (fails - LOGIN_FAILS_PER_IP)) : 0;
    this.penalties.set(ip, { fails, until: seconds ? Date.now() + seconds * 1000 : 0 });
  }

  private uniqueNickname(base: string, exceptId?: string): string {
    const rows = this.db.prepare('SELECT id, nickname FROM users').all() as { id: string; nickname: string }[];
    const taken = new Set(
      rows.filter((row) => row.id !== exceptId).map((row) => row.nickname.toLocaleLowerCase('hr')),
    );
    if (!taken.has(base.toLocaleLowerCase('hr'))) return base;
    let n = 2;
    while (taken.has(`${base} (${n})`.toLocaleLowerCase('hr'))) n += 1;
    return `${base} (${n})`;
  }
}
