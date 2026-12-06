-- Phase 12: staff roles, party membership, library allowlist.

CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('owner','admin','waiter')),
  secret_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX one_owner ON staff(role) WHERE role = 'owner' AND active = 1;

CREATE TABLE staff_sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  device_label TEXT,
  user_agent TEXT,
  last_ip TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE party_members (
  party_id TEXT NOT NULL REFERENCES parties(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','kicked','banned')),
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT REFERENCES staff(id),
  reason TEXT,
  deny_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (party_id, user_id)
);

ALTER TABLE users ADD COLUMN banned_until INTEGER;
ALTER TABLE users ADD COLUMN ban_reason TEXT;
ALTER TABLE users ADD COLUMN messaging_blocked INTEGER NOT NULL DEFAULT 0;

CREATE TABLE library_allowlist (
  id INTEGER PRIMARY KEY,
  root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_dir TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(root_id, rel_dir)
);

ALTER TABLE audit_log ADD COLUMN actor_type TEXT;
ALTER TABLE audit_log ADD COLUMN actor_id TEXT;
