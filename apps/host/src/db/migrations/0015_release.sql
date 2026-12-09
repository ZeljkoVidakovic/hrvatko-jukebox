-- Release 0.3: delivered quantities, and integer money at the database.

ALTER TABLE order_items ADD COLUMN delivered_qty INTEGER;

CREATE TRIGGER IF NOT EXISTS charges_amount_int BEFORE INSERT ON charges
WHEN typeof(NEW.amount_minor) != 'integer'
BEGIN
  SELECT RAISE(ABORT, 'amount_minor must be an integer');
END;

CREATE TRIGGER IF NOT EXISTS payments_amount_int BEFORE INSERT ON payments
WHEN typeof(NEW.amount_minor) != 'integer'
BEGIN
  SELECT RAISE(ABORT, 'amount_minor must be an integer');
END;

CREATE TRIGGER IF NOT EXISTS products_money_int BEFORE INSERT ON products
WHEN typeof(NEW.price_minor) != 'integer'
  OR (NEW.promo_price_minor IS NOT NULL AND typeof(NEW.promo_price_minor) != 'integer')
  OR (NEW.stock_count IS NOT NULL AND typeof(NEW.stock_count) != 'integer')
BEGIN
  SELECT RAISE(ABORT, 'price and stock must be integers');
END;

CREATE TRIGGER IF NOT EXISTS products_money_int_upd BEFORE UPDATE OF price_minor, promo_price_minor, stock_count ON products
WHEN typeof(NEW.price_minor) != 'integer'
  OR (NEW.promo_price_minor IS NOT NULL AND typeof(NEW.promo_price_minor) != 'integer')
  OR (NEW.stock_count IS NOT NULL AND typeof(NEW.stock_count) != 'integer')
BEGIN
  SELECT RAISE(ABORT, 'price and stock must be integers');
END;

CREATE TRIGGER IF NOT EXISTS order_items_money_int BEFORE INSERT ON order_items
WHEN typeof(NEW.unit_price_minor) != 'integer' OR typeof(NEW.line_total_minor) != 'integer'
BEGIN
  SELECT RAISE(ABORT, 'price must be an integer');
END;
