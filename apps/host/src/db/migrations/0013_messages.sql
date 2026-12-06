-- Phase 18: guest threads, announcements, canned replies, notification prefs.

CREATE TABLE threads (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  table_session_id INTEGER REFERENCES table_sessions(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','handled')),
  last_message_at INTEGER NOT NULL,
  handled_by TEXT,
  handled_at INTEGER,
  UNIQUE(party_id, user_id)
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  thread_id INTEGER NOT NULL REFERENCES threads(id),
  sender_type TEXT NOT NULL CHECK(sender_type IN ('guest','staff','system')),
  sender_user_id TEXT,
  sender_staff_id TEXT,
  kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','call_waiter','request_bill','water','music_problem','other')),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  staff_seen_at INTEGER,
  staff_seen_by TEXT,
  guest_seen_at INTEGER
);

CREATE TABLE announcements (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  text_i18n TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);

CREATE TABLE canned_replies (
  id INTEGER PRIMARY KEY,
  text_i18n TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE staff_notification_prefs (
  staff_id TEXT PRIMARY KEY REFERENCES staff(id),
  sound INTEGER NOT NULL DEFAULT 1,
  volume REAL NOT NULL DEFAULT 0.7,
  native INTEGER NOT NULL DEFAULT 1,
  muted_types TEXT NOT NULL DEFAULT '[]'
);
