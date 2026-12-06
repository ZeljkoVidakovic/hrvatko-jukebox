CREATE TABLE IF NOT EXISTS upload_folders (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  folder_name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  track_id INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_uploads_user ON uploads(user_id, sha256);
