-- Phase 19: sponsor banners. Promo schedule columns are on products from 0010.

CREATE TABLE sponsors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  link_url TEXT,
  image_file TEXT NOT NULL,
  image_file_wide TEXT,
  alt_i18n TEXT,
  weight INTEGER NOT NULL DEFAULT 5 CHECK(weight BETWEEN 1 AND 10),
  active INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER,
  ends_at INTEGER,
  days_mask INTEGER NOT NULL DEFAULT 127,
  time_from TEXT,
  time_to TEXT,
  max_impressions INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sponsor_stats (
  sponsor_id INTEGER NOT NULL REFERENCES sponsors(id),
  party_id TEXT NOT NULL,
  day TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(sponsor_id, party_id, day)
);

CREATE TABLE sponsor_dedupe (
  sponsor_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('impression','click')),
  at INTEGER NOT NULL,
  PRIMARY KEY(sponsor_id, user_id, kind)
);
