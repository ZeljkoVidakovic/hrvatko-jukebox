-- Phase 15: bar menu. Products are archived, not deleted, so history can keep its ids.

CREATE TABLE product_categories (
  id INTEGER PRIMARY KEY,
  name_i18n TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku TEXT UNIQUE,
  category_id INTEGER REFERENCES product_categories(id),
  name_i18n TEXT NOT NULL,
  description_i18n TEXT,
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
  image_file TEXT,
  available INTEGER NOT NULL DEFAULT 1,
  stock_mode TEXT NOT NULL DEFAULT 'none' CHECK(stock_mode IN ('none','count')),
  stock_count INTEGER,
  featured INTEGER NOT NULL DEFAULT 0,
  featured_rank INTEGER NOT NULL DEFAULT 0,
  promo_price_minor INTEGER,
  promo_label_i18n TEXT,
  promo_starts_at INTEGER,
  promo_ends_at INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  promo_days_mask INTEGER NOT NULL DEFAULT 127,
  promo_time_from TEXT,
  promo_time_to TEXT,
  featured_until INTEGER
);

CREATE TABLE import_plans (
  id TEXT PRIMARY KEY,
  created_by TEXT,
  payload TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
