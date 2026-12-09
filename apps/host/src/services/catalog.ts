import type { I18nMap } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import { parseIso, parseProductCsv, toCsv, type ParsedProduct } from './catalog-csv.js';
import type { LiveHub } from './hub.js';
import { effectivePrice, featuredNow } from './schedule.js';
import type { SettingsService } from './settings.js';

export interface ProductRow {
  id: number;
  sku: string | null;
  category_id: number | null;
  name_i18n: string;
  description_i18n: string | null;
  price_minor: number;
  image_file: string | null;
  available: number;
  stock_mode: string;
  stock_count: number | null;
  featured: number;
  featured_rank: number;
  promo_price_minor: number | null;
  promo_label_i18n: string | null;
  promo_starts_at: number | null;
  promo_ends_at: number | null;
  sort: number;
  archived: number;
  promo_days_mask: number;
  promo_time_from: string | null;
  promo_time_to: string | null;
  featured_until: number | null;
}

interface PlanRow {
  row: number;
  action: 'create' | 'update' | 'unchanged' | 'archive';
  sku: string;
  errors: ParsedProduct['errors'];
  warnings: ParsedProduct['warnings'];
  product: ParsedProduct;
}

export class CatalogService {
  private rev = 1;

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
    private readonly hub: LiveHub,
  ) {}

  menu() {
    const now = Date.now();
    const zone = this.settings.get('timezone');
    const hide = this.settings.get('hide_sold_out');
    const categories = this.db
      .prepare('SELECT * FROM product_categories WHERE active = 1 ORDER BY sort, id')
      .all() as { id: number; name_i18n: string; sort: number }[];
    const products = this.db
      .prepare('SELECT * FROM products WHERE archived = 0 ORDER BY sort, id')
      .all() as ProductRow[];
    const visible = products.filter((product) => !(hide && product.available !== 1));
    const featured = visible
      .filter((product) => featuredNow(product, now))
      .sort((a, b) => a.featured_rank - b.featured_rank || a.id - b.id)
      .map((product) => this.present(product, now, zone));
    return {
      rev: this.rev,
      currency: this.settings.get('currency'),
      featured,
      categories: categories.map((category) => ({
        id: category.id,
        name: JSON.parse(category.name_i18n) as I18nMap,
        products: visible
          .filter((product) => product.category_id === category.id)
          .map((product) => this.present(product, now, zone)),
      })),
      uncategorised: visible
        .filter((product) => product.category_id == null)
        .map((product) => this.present(product, now, zone)),
    };
  }

  listAdmin(query: { q?: string; categoryId?: number; archived?: boolean }) {
    const rows = this.db.prepare('SELECT * FROM products ORDER BY sort, id').all() as ProductRow[];
    return rows.filter((row) => {
      if (query.archived === false && row.archived) return false;
      if (query.archived === true && !row.archived) return false;
      if (query.categoryId && row.category_id !== query.categoryId) return false;
      if (query.q) {
        const blob = `${row.sku ?? ''} ${row.name_i18n}`.toLocaleLowerCase('hr');
        if (!blob.includes(query.q.toLocaleLowerCase('hr'))) return false;
      }
      return true;
    });
  }

  create(input: Partial<ProductRow> & { name: I18nMap; priceMinor: number }): number {
    const sku = input.sku || this.nextSku();
    const now = Date.now();
    const info = this.db
      .prepare(
        `INSERT INTO products(sku, category_id, name_i18n, description_i18n, price_minor, available, stock_mode, stock_count, featured, featured_rank, promo_price_minor, promo_label_i18n, promo_starts_at, promo_ends_at, sort, archived, created_at, updated_at, promo_days_mask, promo_time_from, promo_time_to, featured_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sku,
        input.category_id ?? null,
        JSON.stringify(input.name),
        input.description_i18n ?? null,
        input.priceMinor,
        input.available ?? 1,
        input.stock_mode ?? 'none',
        input.stock_count ?? null,
        input.featured ?? 0,
        input.featured_rank ?? 0,
        input.promo_price_minor ?? null,
        input.promo_label_i18n ?? null,
        input.promo_starts_at ?? null,
        input.promo_ends_at ?? null,
        input.sort ?? 0,
        now,
        now,
        input.promo_days_mask ?? 127,
        input.promo_time_from ?? null,
        input.promo_time_to ?? null,
        input.featured_until ?? null,
      );
    this.bump();
    return Number(info.lastInsertRowid);
  }

  patch(id: number, fields: Record<string, unknown>): void {
    for (const key of ['priceMinor', 'promoPriceMinor', 'stockCount', 'featuredRank', 'sort'] as const) {
      const value = fields[key];
      if (value == null) continue;
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        throw new HttpError(400, 'VALIDATION', `${key} must be a whole number`);
      }
    }
    const current = this.product(id);
    const name = fields.name ? JSON.stringify(fields.name) : current.name_i18n;
    const description = fields.description ? JSON.stringify(fields.description) : current.description_i18n;
    this.db
      .prepare(
        `UPDATE products SET name_i18n = ?, description_i18n = ?, price_minor = ?, category_id = ?, available = ?, stock_mode = ?, stock_count = ?, featured = ?, featured_rank = ?, promo_price_minor = ?, promo_label_i18n = ?, promo_starts_at = ?, promo_ends_at = ?, promo_days_mask = ?, promo_time_from = ?, promo_time_to = ?, featured_until = ?, sort = ?, sku = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        name,
        description,
        fields.priceMinor ?? current.price_minor,
        fields.categoryId === undefined ? current.category_id : fields.categoryId,
        fields.available === undefined ? current.available : fields.available ? 1 : 0,
        fields.stockMode ?? current.stock_mode,
        fields.stockCount === undefined ? current.stock_count : fields.stockCount,
        fields.featured === undefined ? current.featured : fields.featured ? 1 : 0,
        fields.featuredRank ?? current.featured_rank,
        fields.promoPriceMinor === undefined ? current.promo_price_minor : fields.promoPriceMinor,
        fields.promoLabel ? JSON.stringify(fields.promoLabel) : current.promo_label_i18n,
        fields.promoStartsAt === undefined ? current.promo_starts_at : fields.promoStartsAt,
        fields.promoEndsAt === undefined ? current.promo_ends_at : fields.promoEndsAt,
        fields.promoDaysMask ?? current.promo_days_mask,
        fields.promoTimeFrom === undefined ? current.promo_time_from : fields.promoTimeFrom,
        fields.promoTimeTo === undefined ? current.promo_time_to : fields.promoTimeTo,
        fields.featuredUntil === undefined ? current.featured_until : fields.featuredUntil,
        fields.sort ?? current.sort,
        fields.sku ?? current.sku,
        Date.now(),
        id,
      );
    this.bump();
  }

  setAvailable(id: number, available: boolean): void {
    this.product(id);
    this.db.prepare('UPDATE products SET available = ?, updated_at = ? WHERE id = ?').run(available ? 1 : 0, Date.now(), id);
    this.bump();
  }

  archive(id: number, archived: boolean): void {
    this.db.prepare('UPDATE products SET archived = ?, updated_at = ? WHERE id = ?').run(archived ? 1 : 0, Date.now(), id);
    this.bump();
  }

  setImage(id: number, file: string): void {
    this.db.prepare('UPDATE products SET image_file = ?, updated_at = ? WHERE id = ?').run(file, Date.now(), id);
    this.bump();
  }

  product(id: number): ProductRow {
    const row = this.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as ProductRow | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
    return row;
  }

  categories() {
    return (this.db.prepare('SELECT * FROM product_categories ORDER BY sort, id').all() as { id: number; name_i18n: string; sort: number; active: number }[]).map(
      (row) => ({ id: row.id, name: JSON.parse(row.name_i18n) as I18nMap, sort: row.sort, active: row.active === 1 }),
    );
  }

  saveCategory(name: I18nMap, sort = 0): number {
    const info = this.db
      .prepare('INSERT INTO product_categories(name_i18n, sort, active) VALUES (?, ?, 1)')
      .run(JSON.stringify(name), sort);
    this.bump();
    return Number(info.lastInsertRowid);
  }

  reorderCategories(ids: number[]): void {
    const update = this.db.prepare('UPDATE product_categories SET sort = ? WHERE id = ?');
    const run = this.db.transaction(() => {
      ids.forEach((id, index) => update.run(index, id));
    });
    run();
    this.bump();
  }

  reorderFeatured(ids: number[]): void {
    const clear = this.db.prepare('UPDATE products SET featured = 0');
    const update = this.db.prepare('UPDATE products SET featured = 1, featured_rank = ? WHERE id = ?');
    const run = this.db.transaction(() => {
      clear.run();
      ids.forEach((id, index) => update.run(index, id));
    });
    run();
    this.bump();
  }

  exportCsv(): string {
    const rows = this.db.prepare('SELECT * FROM products WHERE archived = 0 ORDER BY id').all() as ProductRow[];
    return toCsv(rows.map((row) => this.toCsvRow(row)));
  }

  exportJson(): string {
    const categories = this.categories();
    const products = (this.db.prepare('SELECT * FROM products WHERE archived = 0 ORDER BY id').all() as ProductRow[]).map((row) => ({
      sku: row.sku,
      category: row.category_id,
      name: JSON.parse(row.name_i18n),
      description: row.description_i18n ? JSON.parse(row.description_i18n) : {},
      priceMinor: row.price_minor,
      available: row.available === 1,
      featured: row.featured === 1,
      promo: row.promo_price_minor
        ? { priceMinor: row.promo_price_minor, label: row.promo_label_i18n ? JSON.parse(row.promo_label_i18n) : {} }
        : null,
      stock: { mode: row.stock_mode, count: row.stock_count },
      image: row.image_file,
    }));
    return JSON.stringify({
      format: 'hrvatko-jukebox-products',
      version: 1,
      currency: this.settings.get('currency'),
      categories,
      products,
    });
  }

  templateCsv(): string {
    return toCsv([
      {
        sku: 'P0001',
        category_en: 'Drinks',
        category_hr: 'Pića',
        category_fr: 'Boissons',
        category_de: 'Getränke',
        category_pl: 'Napoje',
        name_en: 'Beer 0.5',
        name_hr: 'Pivo 0,5',
        name_fr: 'Bière 0,5',
        name_de: 'Bier 0,5',
        name_pl: 'Piwo 0,5',
        description_en: 'Draught',
        price: '3.50',
        available: 'yes',
        featured: 'yes',
        featured_rank: '1',
        promo_price: '3.00',
        promo_label_en: 'Happy hour',
        promo_label_hr: 'Sretni sat',
        promo_starts: '2026-06-01T17:00',
        promo_ends: '2026-06-01T19:00',
        stock_mode: 'none',
        sort: '1',
      },
      {
        sku: 'P0002',
        category_en: 'Drinks',
        name_en: 'Spritzer',
        name_hr: 'Špricer',
        price: '2.50',
        available: '1',
        featured: '0',
      },
      {
        sku: 'P0003',
        category_en: 'Food',
        category_hr: 'Hrana',
        name_en: 'Fries',
        name_hr: 'Pomfrit',
        price: '4.50',
        available: 'da',
        featured: 'no',
      },
    ]);
  }

  dryRun(text: string, kind: 'csv' | 'json', actorId: string | null, images: string[] = []): { planId: string; summary: Record<string, number>; rows: PlanRow[] } {
    if (Buffer.byteLength(text) > 5_000_000) throw new HttpError(400, 'VALIDATION', 'File is larger than 5 MB');
    const parsed = kind === 'json' ? this.fromJson(text) : parseProductCsv(text);
    if (parsed.length > 5000) throw new HttpError(400, 'VALIDATION', 'Too many rows');
    const rows = parsed.map((product) => this.classify(product, images));
    const summary = {
      create: rows.filter((row) => row.action === 'create').length,
      update: rows.filter((row) => row.action === 'update').length,
      unchanged: rows.filter((row) => row.action === 'unchanged').length,
      archive: 0,
      errors: rows.reduce((sum, row) => sum + row.errors.length, 0),
      warnings: rows.reduce((sum, row) => sum + row.warnings.length, 0),
    };
    const planId = crypto.randomUUID();
    this.db
      .prepare('INSERT INTO import_plans(id, created_by, payload, summary, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(planId, actorId, JSON.stringify(rows), JSON.stringify(summary), Date.now());
    return { planId, summary, rows };
  }

  apply(planId: string, mode: 'merge' | 'replace', skipInvalid: boolean, confirm: string | undefined, actorId: string | null): { applied: number } {
    const plan = this.db.prepare('SELECT * FROM import_plans WHERE id = ?').get(planId) as
      | { payload: string; created_at: number }
      | undefined;
    if (!plan || Date.now() - plan.created_at > 15 * 60 * 1000) throw new HttpError(404, 'NOT_FOUND', 'Import plan expired');
    const rows = JSON.parse(plan.payload) as PlanRow[];
    const blocking = rows.some((row) => row.errors.length > 0);
    if (blocking && !skipInvalid) throw new HttpError(409, 'CONFLICT', 'Fix the errors or skip invalid rows');
    if (mode === 'replace' && confirm !== 'REPLACE') {
      throw new HttpError(400, 'VALIDATION', 'Type REPLACE to replace the menu');
    }
    const zone = this.settings.get('timezone');
    const run = this.db.transaction(() => {
      let applied = 0;
      const seen = new Set<number>();
      for (const row of rows) {
        if (row.errors.length > 0) continue;
        const id = this.upsertParsed(row.product, zone);
        seen.add(id);
        if (row.action !== 'unchanged') applied += 1;
      }
      if (mode === 'replace') {
        const existing = this.db.prepare('SELECT id FROM products WHERE archived = 0').all() as { id: number }[];
        for (const item of existing) {
          if (!seen.has(item.id)) {
            this.db.prepare('UPDATE products SET archived = 1, updated_at = ? WHERE id = ?').run(Date.now(), item.id);
            applied += 1;
          }
        }
      }
      return applied;
    });
    const applied = run();
    this.audit.write(actorId, 'products.import', { planId, mode, applied }, { actorType: 'staff', actorId });
    this.bump();
    return { applied };
  }

  decrementStock(productId: number, qty: number): void {
    const row = this.product(productId);
    if (row.stock_mode !== 'count' || row.stock_count == null) return;
    const next = row.stock_count - qty;
    if (next < 0) throw new HttpError(409, 'STOCK', 'Not enough left');
    this.db
      .prepare('UPDATE products SET stock_count = ?, available = ? WHERE id = ?')
      .run(next, next === 0 ? 0 : row.available, productId);
  }

  restock(productId: number, qty: number): void {
    const row = this.product(productId);
    if (row.stock_mode !== 'count' || row.stock_count == null) return;
    this.db
      .prepare('UPDATE products SET stock_count = ?, available = 1 WHERE id = ?')
      .run(row.stock_count + qty, productId);
  }

  private classify(product: ParsedProduct, images: string[]): PlanRow {
    const warnings = [...product.warnings];
    if (product.imageFile && !images.includes(product.imageFile)) {
      warnings.push({ row: product.row, column: 'image_file', code: 'IMAGE_MISSING', message: 'Image is not in the ZIP' });
    }
    const match = this.matchExisting(product);
    let action: PlanRow['action'] = match ? 'update' : 'create';
    if (match && match.price_minor === product.priceMinor && match.name_i18n === JSON.stringify(product.name)) {
      action = 'unchanged';
    }
    return { row: product.row, action, sku: product.sku || match?.sku || '', errors: product.errors, warnings, product };
  }

  private matchExisting(product: ParsedProduct): ProductRow | undefined {
    if (product.sku) {
      const bySku = this.db.prepare('SELECT * FROM products WHERE sku = ?').get(product.sku) as ProductRow | undefined;
      if (bySku) return bySku;
    }
    if (product.name.en && product.category.en) {
      const rows = this.db.prepare('SELECT * FROM products WHERE archived = 0').all() as ProductRow[];
      return rows.find((row) => {
        const name = JSON.parse(row.name_i18n) as I18nMap;
        return name.en?.toLocaleLowerCase('en') === product.name.en?.toLocaleLowerCase('en');
      });
    }
    return undefined;
  }

  private upsertParsed(product: ParsedProduct, zone: string): number {
    const categoryId = this.categoryId(product.category);
    const existing = this.matchExisting(product);
    const promoStarts = product.promoStarts ? parseIso(product.promoStarts, zone) : null;
    const promoEnds = product.promoEnds ? parseIso(product.promoEnds, zone) : null;
    if (!existing) {
      return this.create({
        sku: product.sku || undefined,
        category_id: categoryId,
        name: product.name,
        description_i18n: JSON.stringify(product.description),
        priceMinor: product.priceMinor,
        available: product.available ? 1 : 0,
        stock_mode: product.stockMode,
        stock_count: product.stockCount,
        featured: product.featured ? 1 : 0,
        featured_rank: product.featuredRank,
        promo_price_minor: product.promoPriceMinor,
        promo_label_i18n: JSON.stringify(product.promoLabel),
        promo_starts_at: promoStarts,
        promo_ends_at: promoEnds,
        sort: product.sort,
      });
    }
    this.patch(existing.id, {
      name: product.name,
      description: product.description,
      priceMinor: product.priceMinor,
      categoryId,
      available: product.available,
      stockMode: product.stockMode,
      stockCount: product.stockCount,
      featured: product.featured,
      featuredRank: product.featuredRank,
      promoPriceMinor: product.promoPriceMinor,
      promoLabel: product.promoLabel,
      promoStartsAt: promoStarts,
      promoEndsAt: promoEnds,
      sort: product.sort,
      sku: product.sku || existing.sku,
    });
    return existing.id;
  }

  private categoryId(name: I18nMap): number | null {
    if (!name.en && !name.hr) return null;
    const rows = this.db.prepare('SELECT id, name_i18n FROM product_categories').all() as { id: number; name_i18n: string }[];
    const found = rows.find((row) => {
      const parsed = JSON.parse(row.name_i18n) as I18nMap;
      return parsed.en && name.en && parsed.en.toLocaleLowerCase('en') === name.en.toLocaleLowerCase('en');
    });
    if (found) return found.id;
    return this.saveCategory(name);
  }

  private fromJson(text: string): ParsedProduct[] {
    const body = JSON.parse(text) as {
      format?: string;
      version?: number;
      currency?: string;
      products?: {
        sku?: string;
        name?: I18nMap;
        description?: I18nMap;
        priceMinor?: number;
        available?: boolean;
        featured?: boolean;
        category?: string;
        promo?: { priceMinor?: number; label?: I18nMap };
        stock?: { mode?: string; count?: number };
        image?: string;
      }[];
    };
    if (body.format !== 'hrvatko-jukebox-products' || body.version !== 1) {
      throw new HttpError(400, 'VALIDATION', 'JSON format or version is not supported');
    }
    if (body.currency && body.currency !== this.settings.get('currency')) {
      throw new HttpError(409, 'CONFLICT', `Currency is ${body.currency}; this venue uses ${this.settings.get('currency')}`);
    }
    return (body.products ?? []).map((product, index) => {
      const errors = [];
      if (product.priceMinor == null || product.priceMinor < 0) {
        errors.push({ row: index + 1, column: 'priceMinor', code: 'PRICE', message: 'priceMinor is required' });
      }
      return {
        row: index + 1,
        sku: product.sku ?? '',
        category: product.category ? { en: product.category } : {},
        name: product.name ?? {},
        description: product.description ?? {},
        priceMinor: product.priceMinor ?? 0,
        available: product.available !== false,
        featured: product.featured === true,
        featuredRank: 0,
        promoPriceMinor: product.promo?.priceMinor ?? null,
        promoLabel: product.promo?.label ?? {},
        promoStarts: '',
        promoEnds: '',
        stockMode: product.stock?.mode === 'count' ? 'count' : 'none',
        stockCount: product.stock?.count ?? null,
        sort: index,
        imageFile: product.image ?? '',
        errors,
        warnings: [],
      } as ParsedProduct;
    });
  }

  private toCsvRow(row: ProductRow): Record<string, string> {
    const name = JSON.parse(row.name_i18n) as I18nMap;
    const description = row.description_i18n ? (JSON.parse(row.description_i18n) as I18nMap) : {};
    const category = row.category_id
      ? ((JSON.parse(
          (this.db.prepare('SELECT name_i18n FROM product_categories WHERE id = ?').get(row.category_id) as { name_i18n: string } | undefined)
            ?.name_i18n || '{}',
        ) as I18nMap) ?? {})
      : {};
    const promo = row.promo_label_i18n ? (JSON.parse(row.promo_label_i18n) as I18nMap) : {};
    const price = (row.price_minor / 100).toFixed(2);
    return {
      sku: row.sku ?? '',
      category_en: category.en ?? '',
      category_hr: category.hr ?? '',
      category_fr: category.fr ?? '',
      category_de: category.de ?? '',
      category_pl: category.pl ?? '',
      name_en: name.en ?? '',
      name_hr: name.hr ?? '',
      name_fr: name.fr ?? '',
      name_de: name.de ?? '',
      name_pl: name.pl ?? '',
      description_en: description.en ?? '',
      description_hr: description.hr ?? '',
      description_fr: description.fr ?? '',
      description_de: description.de ?? '',
      description_pl: description.pl ?? '',
      price,
      available: row.available ? '1' : '0',
      featured: row.featured ? '1' : '0',
      featured_rank: String(row.featured_rank),
      promo_price: row.promo_price_minor == null ? '' : (row.promo_price_minor / 100).toFixed(2),
      promo_label_en: promo.en ?? '',
      promo_label_hr: promo.hr ?? '',
      promo_label_fr: promo.fr ?? '',
      promo_label_de: promo.de ?? '',
      promo_label_pl: promo.pl ?? '',
      stock_mode: row.stock_mode,
      stock_count: row.stock_count == null ? '' : String(row.stock_count),
      sort: String(row.sort),
      image_file: row.image_file ?? '',
    };
  }

  private nextSku(): string {
    const row = this.db.prepare(`SELECT sku FROM products WHERE sku LIKE 'P%' ORDER BY id DESC LIMIT 1`).get() as
      | { sku: string }
      | undefined;
    const n = row ? Number(row.sku.replace(/\D/g, '')) + 1 : 1;
    return `P${String(n).padStart(4, '0')}`;
  }

  private present(row: ProductRow, now: number, zone: string) {
    const price = effectivePrice(row, now, zone);
    return {
      id: row.id,
      sku: row.sku,
      name: JSON.parse(row.name_i18n) as I18nMap,
      description: row.description_i18n ? (JSON.parse(row.description_i18n) as I18nMap) : {},
      priceMinor: row.price_minor,
      effectiveMinor: price.priceMinor,
      promo: price.promo,
      promoPriceMinor: price.promo ? row.promo_price_minor : null,
      promoLabel: row.promo_label_i18n ? (JSON.parse(row.promo_label_i18n) as I18nMap) : null,
      available: row.available === 1,
      featured: featuredNow(row, now),
      stockMode: row.stock_mode,
      stockCount: row.stock_count,
      image: row.image_file ? `/api/product-image/${row.id}/full` : null,
    };
  }

  private bump(): void {
    this.rev += 1;
    this.hub.broadcast({ type: 'menu.updated', rev: this.rev });
  }
}
