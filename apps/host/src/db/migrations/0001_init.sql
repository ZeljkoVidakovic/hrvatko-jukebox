-- Phase 1: settings and library. Later phases add their own migrations.

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS library_roots (
  id INTEGER PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,
  label TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('folder', 'uploads')),
  enabled INTEGER NOT NULL DEFAULT 1,
  last_scan_at INTEGER,
  last_scan_status TEXT
);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY,
  root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_path TEXT NOT NULL,
  rel_dir TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  sha256 TEXT,
  title TEXT,
  artist TEXT,
  album TEXT,
  album_artist TEXT,
  track_no INTEGER,
  disc_no INTEGER,
  year INTEGER,
  genre TEXT,
  duration_ms INTEGER,
  codec TEXT,
  bitrate INTEGER,
  art_hash TEXT,
  uploaded_by TEXT,
  added_at INTEGER NOT NULL,
  missing INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, rel_path)
);

CREATE INDEX IF NOT EXISTS idx_tracks_dir ON tracks(root_id, rel_dir);
CREATE INDEX IF NOT EXISTS idx_tracks_missing ON tracks(root_id, missing);

CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(
  title,
  artist,
  album,
  genre,
  rel_path,
  content='tracks',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS tracks_ai AFTER INSERT ON tracks BEGIN
  INSERT INTO tracks_fts(rowid, title, artist, album, genre, rel_path)
  VALUES (new.id, coalesce(new.title, ''), coalesce(new.artist, ''), coalesce(new.album, ''), coalesce(new.genre, ''), new.rel_path);
END;

CREATE TRIGGER IF NOT EXISTS tracks_ad AFTER DELETE ON tracks BEGIN
  INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, genre, rel_path)
  VALUES ('delete', old.id, coalesce(old.title, ''), coalesce(old.artist, ''), coalesce(old.album, ''), coalesce(old.genre, ''), old.rel_path);
END;

CREATE TRIGGER IF NOT EXISTS tracks_au AFTER UPDATE ON tracks BEGIN
  INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, genre, rel_path)
  VALUES ('delete', old.id, coalesce(old.title, ''), coalesce(old.artist, ''), coalesce(old.album, ''), coalesce(old.genre, ''), old.rel_path);
  INSERT INTO tracks_fts(rowid, title, artist, album, genre, rel_path)
  VALUES (new.id, coalesce(new.title, ''), coalesce(new.artist, ''), coalesce(new.album, ''), coalesce(new.genre, ''), new.rel_path);
END;
