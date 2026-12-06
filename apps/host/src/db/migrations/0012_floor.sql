-- Phase 17: floor plans. Table layout columns already exist from the ordering migration
-- because SQLite cannot add a foreign key later without rebuilding the table.

CREATE TABLE floor_plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 1200,
  height INTEGER NOT NULL DEFAULT 800,
  background_file TEXT,
  background_opacity REAL DEFAULT 0.3,
  sort INTEGER NOT NULL DEFAULT 0,
  layout_rev INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE zones (
  id INTEGER PRIMARY KEY,
  floor_plan_id INTEGER NOT NULL REFERENCES floor_plans(id),
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  x REAL NOT NULL,
  y REAL NOT NULL,
  w REAL NOT NULL,
  h REAL NOT NULL
);

CREATE TABLE floor_items (
  id INTEGER PRIMARY KEY,
  floor_plan_id INTEGER NOT NULL REFERENCES floor_plans(id),
  kind TEXT NOT NULL CHECK(kind IN ('bar','stage','dj','entrance','wc','wall','label','plant')),
  label TEXT,
  x REAL NOT NULL,
  y REAL NOT NULL,
  w REAL NOT NULL,
  h REAL NOT NULL,
  rotation REAL NOT NULL DEFAULT 0,
  color TEXT
);
