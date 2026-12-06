-- Phase 16: tables, sessions, orders, and the notification inbox core.

CREATE TABLE tables (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 4,
  kind TEXT NOT NULL DEFAULT 'floor' CHECK(kind IN ('floor','adhoc')),
  party_id TEXT REFERENCES parties(id),
  qr_token TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  floor_plan_id INTEGER,
  zone_id INTEGER,
  shape TEXT NOT NULL DEFAULT 'rect' CHECK(shape IN ('rect','round')),
  x REAL,
  y REAL,
  w REAL DEFAULT 90,
  h REAL DEFAULT 90,
  rotation REAL DEFAULT 0
);

CREATE UNIQUE INDEX tables_label_floor ON tables(label) WHERE kind = 'floor' AND active = 1;

CREATE TABLE table_sessions (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  table_id INTEGER NOT NULL REFERENCES tables(id),
  host_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending_open' CHECK(status IN ('pending_open','open','closed')),
  join_mode TEXT NOT NULL DEFAULT 'approve_by_host' CHECK(join_mode IN ('approve_by_host','open','staff_only')),
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);

CREATE UNIQUE INDEX one_open_session_per_table ON table_sessions(party_id, table_id)
  WHERE status IN ('pending_open','open');

CREATE TABLE table_members (
  table_session_id INTEGER NOT NULL REFERENCES table_sessions(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('host','member')),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','removed','left')),
  requested_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by_user TEXT,
  decided_by_staff TEXT,
  PRIMARY KEY (table_session_id, user_id)
);

CREATE UNIQUE INDEX one_active_table_per_user ON table_members(user_id)
  WHERE status IN ('pending','approved');

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  tab_id INTEGER NOT NULL REFERENCES tabs(id),
  table_session_id INTEGER REFERENCES table_sessions(id),
  user_id TEXT REFERENCES users(id),
  placed_by_staff TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','accepted','served','cancelled')),
  note TEXT,
  total_minor INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  accepted_by TEXT,
  served_at INTEGER,
  served_by TEXT,
  cancelled_at INTEGER,
  cancelled_by TEXT,
  cancel_reason TEXT,
  idempotency_key TEXT
);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  name_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  promo_applied INTEGER NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 20),
  line_total_minor INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','attention','urgent')),
  table_session_id INTEGER,
  user_id TEXT,
  ref_type TEXT,
  ref_id TEXT,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_by TEXT,
  ack_count INTEGER NOT NULL DEFAULT 0,
  escalated INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX notif_open ON notifications(party_id, resolved_at, table_session_id);
