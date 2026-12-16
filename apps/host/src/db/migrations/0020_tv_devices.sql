CREATE TABLE tv_devices (
  id TEXT PRIMARY KEY,
  name TEXT,
  pairing_code TEXT NOT NULL UNIQUE,
  screen TEXT NOT NULL DEFAULT 'mixed',
  last_seen INTEGER NOT NULL,
  user_agent TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
