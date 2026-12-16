-- Personal mode now lets guests add songs. Keep any existing guests_can_queue
-- value; only fill the default when the row is missing.

INSERT INTO settings(key, value, updated_at)
SELECT 'guests_can_queue', 'true', CAST(strftime('%s','now') AS INTEGER) * 1000
WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = 'guests_can_queue');
