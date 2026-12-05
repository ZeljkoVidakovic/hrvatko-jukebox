CREATE TABLE radio_sources (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('radio_browser','m3u','pls','json','manual')),
  config TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  last_fetched_at INTEGER,
  last_status TEXT CHECK(last_status IN ('never','ok','error')) DEFAULT 'never',
  last_error TEXT,
  station_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE radio_stations (
  id INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES radio_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  stream_url TEXT NOT NULL,
  url_resolved TEXT,
  homepage TEXT,
  favicon_url TEXT,
  favicon_file TEXT,
  codec TEXT,
  bitrate INTEGER,
  is_hls INTEGER NOT NULL DEFAULT 0,
  country TEXT,
  countrycode TEXT,
  language TEXT,
  tags TEXT,
  votes INTEGER,
  last_check_ok INTEGER,
  missing INTEGER NOT NULL DEFAULT 0,
  last_fetched_at INTEGER NOT NULL,
  UNIQUE(source_id, external_id)
);

CREATE INDEX idx_radio_country ON radio_stations(countrycode);
CREATE INDEX idx_radio_source ON radio_stations(source_id);

CREATE VIRTUAL TABLE radio_stations_fts USING fts5(
  name, tags, country, language,
  content='radio_stations',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER radio_stations_ai AFTER INSERT ON radio_stations BEGIN
  INSERT INTO radio_stations_fts(rowid, name, tags, country, language)
  VALUES (new.id, new.name, coalesce(new.tags, ''), coalesce(new.country, ''), coalesce(new.language, ''));
END;

CREATE TRIGGER radio_stations_ad AFTER DELETE ON radio_stations BEGIN
  INSERT INTO radio_stations_fts(radio_stations_fts, rowid, name, tags, country, language)
  VALUES ('delete', old.id, old.name, coalesce(old.tags, ''), coalesce(old.country, ''), coalesce(old.language, ''));
END;

CREATE TRIGGER radio_stations_au AFTER UPDATE ON radio_stations BEGIN
  INSERT INTO radio_stations_fts(radio_stations_fts, rowid, name, tags, country, language)
  VALUES ('delete', old.id, old.name, coalesce(old.tags, ''), coalesce(old.country, ''), coalesce(old.language, ''));
  INSERT INTO radio_stations_fts(rowid, name, tags, country, language)
  VALUES (new.id, new.name, coalesce(new.tags, ''), coalesce(new.country, ''), coalesce(new.language, ''));
END;

CREATE TABLE radio_favorites (
  source_id INTEGER NOT NULL,
  external_id TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY(source_id, external_id)
);

CREATE TABLE radio_history (
  id INTEGER PRIMARY KEY,
  station_id INTEGER,
  started_at INTEGER,
  ended_at INTEGER
);
