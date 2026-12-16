import { ADMIN_SESSION_MS, USER_TOKEN_MS } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { LOGIN_FAILS_PER_IP } from '@hrvatko-jukebox/shared';
import { hashPassword, newSecret, sha256, verifyPassword } from '../util/hash.js';
import { isLoopback } from '../util/ip.js';
import { RateLimit } from '../util/rate-limit.js';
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

const USERNAME = /^[\p{L}\p{N}_.-]{2,24}$/u;

export function normalUsername(input: string): string {
  const name = input.normalize('NFC').trim();
  if (!USERNAME.test(name) || name.toLocaleLowerCase('hr') === 'host') {
    throw new HttpError(400, 'VALIDATION', 'Username must be 2–24 letters or numbers');
  }
  return name;
}

export function assertGuestPin(pin: string): void {
  if (!/^\d{6}$/.test(pin) || /^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') {
    throw new HttpError(400, 'PIN_WEAK', 'PIN must be 6 digits and not obvious');
  }
}

export class AuthService {
  private readonly penalties = new Map<string, { fails: number; until: number }>();
  private readonly pinLimits = new RateLimit();
  private readonly localCodes = new Map<string, { expiresAt: number }>();
  private names: { assertAllowed(nickname: string, actor?: string | null): void } | null = null;

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
  ) {}

  attachBannedNames(names: { assertAllowed(nickname: string, actor?: string | null): void }): void {
    this.names = names;
  }

  setupRequired(): boolean {
    return !this.settings.raw('admin_password_hash');
  }

  adminUsername(): string {
    return this.settings.raw('admin_username') || 'admin';
  }

  hasExistingData(): boolean {
    if (this.settings.raw('admin_password_hash')) return true;
    const users = this.db.prepare('SELECT count(*) AS n FROM users').get() as { n: number };
    const roots = this.db.prepare('SELECT count(*) AS n FROM library_roots').get() as { n: number };
    return users.n > 1 || roots.n > 0;
  }

  setup(
    password: string,
    ip: string,
    userAgent: string | undefined,
    username?: string,
    passwordAgain?: string,
  ): { joinToken: string; adminToken: string; expiresAt: number } {
    if (passwordAgain != null && passwordAgain !== password) {
      throw new HttpError(400, 'VALIDATION', 'The two passwords do not match');
    }
    if (!this.setupRequired()) throw new HttpError(409, 'CONFLICT', 'Admin password is already set');
    const name = (username ?? 'admin').normalize('NFC').trim() || 'admin';
    this.settings.setRaw('admin_username', name);
    this.settings.setRaw('admin_password_hash', hashPassword(password));
    this.audit.write(null, 'admin.setup', { username: name });
    const session = this.createAdminSession(ip, userAgent);
    return { joinToken: this.joinToken(), ...session };
  }

  wipeAccounts(): void {
    this.db.pragma('foreign_keys = OFF');
    try {
      this.db.prepare('DELETE FROM admin_sessions').run();
      this.db.prepare('DELETE FROM staff_sessions').run();
      this.db.prepare(`DELETE FROM staff WHERE role != 'owner'`).run();
      this.db.prepare('DELETE FROM party_members').run();
      this.db.prepare(`DELETE FROM users WHERE nickname != 'Host'`).run();
      this.db.prepare(`DELETE FROM settings WHERE key IN ('admin_password_hash', 'admin_username')`).run();
      this.audit.write(null, 'admin.wipe', {});
    } finally {
      this.db.pragma('foreign_keys = ON');
    }
  }

  joinToken(): string {
    const row = this.db.prepare(`SELECT join_token FROM parties WHERE status = 'active' ORDER BY created_at LIMIT 1`).get() as
      | { join_token: string }
      | undefined;
    if (!row) throw new HttpError(500, 'INTERNAL', 'No active party');
    return row.join_token;
  }

  login(
    password: string,
    ip: string,
    userAgent: string | undefined,
    username?: string,
  ): { adminToken: string; expiresAt: number } {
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
    const expected = this.adminUsername();
    const given = (username ?? expected).normalize('NFC').trim();
    const stored = this.settings.raw('admin_password_hash');
    const nameOk = given.localeCompare(expected, undefined, { sensitivity: 'accent' }) === 0;
    const ok = Boolean(stored && nameOk && verifyPassword(password, stored));
    if (!ok) {
      if (!loopback) this.noteLoginFailure(ip);
      this.audit.write(ip, 'admin.login_failed', {});
      throw new HttpError(401, 'UNAUTHORIZED', 'Admin login: wrong username or password');
    }
    if (!loopback) this.penalties.delete(ip);
    return this.createAdminSession(ip, userAgent);
  }

  mintLocalOpen(loopbackOrigin: string): { code: string; url: string; expiresInSec: number } {
    this.purgeLocalCodes();
    const code = newSecret().token;
    this.localCodes.set(code, { expiresAt: Date.now() + 60_000 });
    const url = `${loopbackOrigin.replace(/\/$/, '')}/host?auto=${encodeURIComponent(code)}`;
    return { code, url, expiresInSec: 60 };
  }

  redeemLocalOpen(code: string, ip: string, userAgent: string | undefined): { adminToken: string; expiresAt: number } {
    this.purgeLocalCodes();
    const row = this.localCodes.get(code);
    this.localCodes.delete(code);
    if (!isLoopback(ip)) {
      throw new HttpError(403, 'FORBIDDEN', 'Open this page on the computer running Hrvatko Jukebox');
    }
    if (!row || row.expiresAt < Date.now()) {
      throw new HttpError(401, 'UNAUTHORIZED', 'That sign-in link has expired. Use the tray → Open Admin.');
    }
    return this.createAdminSession(ip, userAgent);
  }

  localTrustedSession(ip: string, userAgent: string | undefined): { adminToken: string; expiresAt: number } {
    if (this.setupRequired()) throw new HttpError(409, 'SETUP_REQUIRED', 'Set an admin password on the host first');
    if (!this.settings.get('trust_this_pc')) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Trust this PC is off. Sign in with username and password.');
    }
    return this.createAdminSession(ip, userAgent);
  }

  listAdminAccounts(): { username: string }[] {
    const extra = this.db
      .prepare(`SELECT display_name FROM staff WHERE role IN ('owner', 'admin') AND active = 1`)
      .all() as { display_name: string }[];
    const names = new Set<string>([this.adminUsername()]);
    for (const row of extra) names.add(row.display_name);
    return [...names].map((username) => ({ username }));
  }

  resetAdminPassword(username: string, password: string): void {
    if (username.normalize('NFC').trim().localeCompare(this.adminUsername(), undefined, { sensitivity: 'accent' }) !== 0) {
      const staff = this.db
        .prepare(`SELECT id FROM staff WHERE display_name = ? COLLATE NOCASE AND role IN ('owner', 'admin') AND active = 1`)
        .get(username) as { id: string } | undefined;
      if (!staff) throw new HttpError(404, 'NOT_FOUND', 'Admin not found');
      this.db.prepare('UPDATE staff SET secret_hash = ? WHERE id = ?').run(hashPassword(password), staff.id);
      this.db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(staff.id);
      this.audit.write(null, 'admin.password_reset', { username });
      return;
    }
    this.settings.setRaw('admin_password_hash', hashPassword(password));
    this.db.prepare('DELETE FROM admin_sessions').run();
    this.audit.write(null, 'admin.password_reset', { username: this.adminUsername() });
  }

  addAdmin(username: string, password: string): { username: string } {
    const name = normalUsername(username);
    if (name.localeCompare(this.adminUsername(), undefined, { sensitivity: 'accent' }) === 0) {
      throw new HttpError(409, 'CONFLICT', 'That admin already exists');
    }
    const taken = this.db
      .prepare(`SELECT id FROM staff WHERE display_name = ? COLLATE NOCASE AND active = 1`)
      .get(name) as { id: string } | undefined;
    if (taken) throw new HttpError(409, 'CONFLICT', 'That admin already exists');
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO staff(id, display_name, role, secret_hash, active, created_at) VALUES (?, ?, 'admin', ?, 1, ?)`,
      )
      .run(id, name, hashPassword(password), Date.now());
    this.audit.write(null, 'admin.added', { username: name });
    return { username: name };
  }

  private createAdminSession(ip: string, userAgent: string | undefined): { adminToken: string; expiresAt: number } {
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

  private purgeLocalCodes(): void {
    const now = Date.now();
    for (const [code, row] of this.localCodes) {
      if (row.expiresAt < now) this.localCodes.delete(code);
    }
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
    this.names?.assertAllowed(clean);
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

  signup(joinToken: string | undefined, username: string, pin: string, ip: string | undefined, userAgent: string | undefined): {
    userToken: string;
    user: { id: string; nickname: string; username: string };
  } {
    if (this.settings.get('join_locked')) throw new HttpError(403, 'JOIN_LOCKED', 'Joining is locked');
    const requireQr = this.settings.get('require_qr_to_join');
    const token = joinToken?.trim() || (requireQr ? '' : this.joinToken());
    if (!token) throw new HttpError(403, 'INVALID_TOKEN', 'Scan the QR code to join');
    const party = this.db
      .prepare(`SELECT id FROM parties WHERE status = 'active' AND join_token = ?`)
      .get(token) as { id: string } | undefined;
    if (!party) throw new HttpError(403, 'INVALID_TOKEN', 'That join link is not valid');
    const name = normalUsername(username);
    this.names?.assertAllowed(name);
    assertGuestPin(pin);
    const taken = this.db
      .prepare(`SELECT id FROM users WHERE username = ? COLLATE NOCASE`)
      .get(name) as { id: string } | undefined;
    if (taken) throw new HttpError(409, 'CONFLICT', 'That username is taken');
    const secret = newSecret();
    const id = crypto.randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO users(id, nickname, username, pin_hash, token_hash, created_at, last_seen_at, user_agent, last_ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, name, hashPassword(pin), secret.hash, now, now, userAgent ?? null, ip ?? null);
    return { userToken: secret.token, user: { id, nickname: name, username: name } };
  }

  loginGuest(username: string, pin: string, ip: string): { userToken: string; user: { id: string; nickname: string; username: string } } {
    const name = username.normalize('NFC').trim();
    const key = `pin:${name.toLocaleLowerCase('hr')}`;
    const ipKey = `pin-ip:${ip}`;
    const byName = this.pinLimits.status(key, 5, 5 * 60 * 1000);
    const byIp = this.pinLimits.status(ipKey, 20, 5 * 60 * 1000);
    if (!byName.ok || !byIp.ok) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many PIN attempts', {
        retryAfterSec: Math.max(byName.retryAfterSec, byIp.retryAfterSec),
      });
    }
    const row = this.db.prepare(`SELECT * FROM users WHERE username = ? COLLATE NOCASE`).get(name) as
      | (UserRow & { username: string | null; pin_hash: string | null })
      | undefined;
    if (!row?.pin_hash || !verifyPassword(pin, row.pin_hash)) {
      this.pinLimits.fail(key, 5 * 60 * 1000);
      this.pinLimits.fail(ipKey, 5 * 60 * 1000);
      throw new HttpError(401, 'UNAUTHORIZED', 'Guest login: wrong username or PIN');
    }
    const secret = newSecret();
    this.db.prepare('UPDATE users SET token_hash = ?, last_seen_at = ?, last_ip = ? WHERE id = ?').run(secret.hash, Date.now(), ip, row.id);
    return { userToken: secret.token, user: { id: row.id, nickname: row.nickname, username: row.username ?? row.nickname } };
  }

  logoutUser(token: string | undefined): void {
    if (!token) return;
    this.db.prepare('UPDATE users SET token_hash = ? WHERE token_hash = ?').run(sha256(crypto.randomUUID()), sha256(token));
  }

  setGuestPin(userId: string, pin: string): void {
    assertGuestPin(pin);
    const row = this.db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Guest not found');
    this.db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPassword(pin), userId);
  }

  userHistory(userId: string): {
    user: { id: string; nickname: string; username: string | null };
    folder: string | null;
    uploads: { id: number; title: string }[];
    queue: { id: number; title: string; status: string; addedAt: number }[];
    orders: { id: number; status: string; totalMinor: number }[];
    tabBalance: number;
  } {
    const user = this.db.prepare('SELECT id, nickname, username FROM users WHERE id = ?').get(userId) as
      | { id: string; nickname: string; username: string | null }
      | undefined;
    if (!user) throw new HttpError(404, 'NOT_FOUND', 'Guest not found');
    const folderRow = this.db.prepare('SELECT folder_name FROM upload_folders WHERE user_id = ?').get(userId) as
      | { folder_name: string }
      | undefined;
    const uploads = this.db
      .prepare(`SELECT id, title FROM tracks WHERE uploaded_by = ? AND missing = 0 ORDER BY id DESC LIMIT 50`)
      .all(userId) as { id: number; title: string }[];
    const queue = this.db
      .prepare(
        `SELECT q.id, q.status, q.added_at AS addedAt, t.title FROM queue_items q JOIN tracks t ON t.id = q.track_id
         WHERE q.user_id = ? ORDER BY q.id DESC LIMIT 50`,
      )
      .all(userId) as { id: number; title: string; status: string; addedAt: number }[];
    const orders = this.db
      .prepare(`SELECT id, status, total_minor AS totalMinor FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 30`)
      .all(userId) as { id: number; status: string; totalMinor: number }[];
    const tab = this.db
      .prepare(`SELECT id FROM tabs WHERE user_id = ? AND kind = 'person' ORDER BY id DESC LIMIT 1`)
      .get(userId) as { id: number } | undefined;
    let tabBalance = 0;
    if (tab) {
      const charges = this.db
        .prepare(`SELECT coalesce(sum(amount_minor),0) AS n FROM charges WHERE tab_id = ? AND voided_at IS NULL`)
        .get(tab.id) as { n: number };
      const payments = this.db
        .prepare(`SELECT coalesce(sum(amount_minor),0) AS n FROM payments WHERE tab_id = ? AND voided_at IS NULL`)
        .get(tab.id) as { n: number };
      tabBalance = charges.n - payments.n;
    }
    return { user, folder: folderRow?.folder_name ?? null, uploads, queue, orders, tabBalance };
  }

  changeNickname(userId: string, nickname: string): string {
    const clean = nickname.trim().slice(0, 24);
    if (!clean || clean.toLocaleLowerCase('hr') === 'host') {
      throw new HttpError(400, 'VALIDATION', 'Choose another name');
    }
    this.names?.assertAllowed(clean, userId);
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
