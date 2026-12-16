CREATE TABLE banned_names (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('exact', 'contains')),
  pattern TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

INSERT INTO banned_names(kind, pattern, created_at) VALUES
  ('contains', 'fuck', 0),
  ('contains', 'shit', 0),
  ('contains', 'cunt', 0),
  ('contains', 'asshole', 0),
  ('contains', 'bitch', 0),
  ('contains', 'jebi', 0),
  ('contains', 'kurac', 0),
  ('contains', 'picka', 0),
  ('contains', 'pička', 0),
  ('contains', 'sranje', 0),
  ('contains', 'govno', 0);

ALTER TABLE tv_devices ADD COLUMN show_names INTEGER NOT NULL DEFAULT 1;
