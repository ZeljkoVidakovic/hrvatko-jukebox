-- Phase 13: a party is an event. Existing rows stay active jukebox events.

ALTER TABLE parties ADD COLUMN mode TEXT NOT NULL DEFAULT 'jukebox' CHECK(mode IN ('jukebox','bar','both'));
ALTER TABLE parties ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active' CHECK(lifecycle IN ('draft','active','closing','closed'));
ALTER TABLE parties ADD COLUMN modules TEXT NOT NULL DEFAULT '{"jukebox":true,"ordering":false,"tokens":false,"sponsors":false}';
ALTER TABLE parties ADD COLUMN settings_snapshot TEXT;
ALTER TABLE parties ADD COLUMN started_at INTEGER;
ALTER TABLE parties ADD COLUMN closed_at INTEGER;
ALTER TABLE parties ADD COLUMN notes TEXT;
