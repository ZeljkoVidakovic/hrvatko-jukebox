-- Phase 14: tabs, charges, payments, song tokens. Ledger rows are append-only.

CREATE TABLE tabs (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK(kind IN ('person','table')),
  user_id TEXT REFERENCES users(id),
  table_session_id INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','bill_requested','paid','closed','written_off')),
  bill_requested_at INTEGER,
  bill_requested_by TEXT,
  closed_at INTEGER,
  closed_by TEXT,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX one_person_tab ON tabs(party_id, user_id) WHERE kind = 'person' AND user_id IS NOT NULL;
CREATE UNIQUE INDEX one_table_tab ON tabs(party_id, table_session_id) WHERE kind = 'table' AND table_session_id IS NOT NULL;

CREATE TABLE charges (
  id INTEGER PRIMARY KEY,
  tab_id INTEGER NOT NULL REFERENCES tabs(id),
  kind TEXT NOT NULL CHECK(kind IN ('order','tokens','manual','discount','tip')),
  user_id TEXT REFERENCES users(id),
  ref_type TEXT,
  ref_id TEXT,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  amount_minor INTEGER NOT NULL,
  created_by_type TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  voided_at INTEGER,
  voided_by TEXT,
  void_reason TEXT,
  idempotency_key TEXT,
  prev_hash TEXT
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  tab_id INTEGER NOT NULL REFERENCES tabs(id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  method TEXT NOT NULL CHECK(method IN ('cash','card','other')),
  for_user_id TEXT REFERENCES users(id),
  external_receipt_no TEXT,
  received_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  note TEXT,
  voided_at INTEGER,
  voided_by TEXT,
  void_reason TEXT,
  idempotency_key TEXT,
  prev_hash TEXT
);

CREATE TRIGGER charges_no_delete BEFORE DELETE ON charges
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TRIGGER charges_no_update BEFORE UPDATE ON charges
WHEN NOT (
  NEW.id IS OLD.id
  AND NEW.tab_id IS OLD.tab_id
  AND NEW.kind IS OLD.kind
  AND NEW.user_id IS OLD.user_id
  AND NEW.ref_type IS OLD.ref_type
  AND NEW.ref_id IS OLD.ref_id
  AND NEW.description IS OLD.description
  AND NEW.qty IS OLD.qty
  AND NEW.amount_minor IS OLD.amount_minor
  AND NEW.created_by_type IS OLD.created_by_type
  AND NEW.created_by IS OLD.created_by
  AND NEW.created_at IS OLD.created_at
  AND NEW.idempotency_key IS OLD.idempotency_key
  AND NEW.prev_hash IS OLD.prev_hash
)
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TRIGGER payments_no_update BEFORE UPDATE ON payments
WHEN NOT (
  NEW.id IS OLD.id
  AND NEW.tab_id IS OLD.tab_id
  AND NEW.amount_minor IS OLD.amount_minor
  AND NEW.method IS OLD.method
  AND NEW.for_user_id IS OLD.for_user_id
  AND NEW.external_receipt_no IS OLD.external_receipt_no
  AND NEW.received_by IS OLD.received_by
  AND NEW.created_at IS OLD.created_at
  AND NEW.note IS OLD.note
  AND NEW.idempotency_key IS OLD.idempotency_key
  AND NEW.prev_hash IS OLD.prev_hash
)
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TABLE token_packs (
  id INTEGER PRIMARY KEY,
  name_i18n TEXT NOT NULL,
  tokens INTEGER NOT NULL CHECK(tokens > 0),
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE token_ledger (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('purchase','grant','spend','refund','adjust','expire')),
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  actor_type TEXT,
  actor_id TEXT,
  created_at INTEGER NOT NULL,
  prev_hash TEXT
);

CREATE TRIGGER token_ledger_no_delete BEFORE DELETE ON token_ledger
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TRIGGER token_ledger_no_update BEFORE UPDATE ON token_ledger
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TABLE token_purchases (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  pack_id INTEGER REFERENCES token_packs(id),
  tokens INTEGER NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  total_minor INTEGER NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('requested','approved','rejected','cancelled','expired')),
  settlement TEXT CHECK(settlement IN ('cash','tab','iou')),
  tab_id INTEGER REFERENCES tabs(id),
  decided_by TEXT REFERENCES staff(id),
  decided_at INTEGER,
  reject_reason TEXT,
  requested_at INTEGER NOT NULL
);

CREATE INDEX token_purchases_open ON token_purchases(party_id, user_id, status);

ALTER TABLE queue_items ADD COLUMN paid_token INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parties ADD COLUMN token_price_minor INTEGER;

CREATE TABLE idempotency_keys (
  key TEXT NOT NULL,
  actor TEXT NOT NULL,
  route TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(key, actor, route)
);

CREATE TABLE event_reports (
  id INTEGER PRIMARY KEY,
  party_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  generated_at INTEGER NOT NULL,
  generated_by TEXT,
  json TEXT NOT NULL,
  UNIQUE(party_id, version)
);
