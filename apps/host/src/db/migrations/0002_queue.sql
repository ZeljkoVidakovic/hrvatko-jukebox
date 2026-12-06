CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0,
  user_agent TEXT,
  last_ip TEXT
);

CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  name TEXT,
  join_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS queue_items (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  track_id INTEGER NOT NULL REFERENCES tracks(id),
  user_id TEXT REFERENCES users(id),
  added_by_admin INTEGER NOT NULL DEFAULT 0,
  sort_key REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'playing', 'played', 'skipped', 'removed')),
  added_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  position_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_queue_active ON queue_items(party_id, status, sort_key);
CREATE INDEX IF NOT EXISTS idx_queue_user ON queue_items(party_id, user_id, status);

CREATE TABLE IF NOT EXISTS play_history (
  id INTEGER PRIMARY KEY,
  party_id TEXT,
  track_id INTEGER,
  user_id TEXT,
  played_at INTEGER,
  completed INTEGER
);
