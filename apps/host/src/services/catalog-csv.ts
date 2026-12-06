import { parse } from 'csv-parse/sync';
import type { I18nMap } from '@hrvatko-jukebox/shared';

export const CSV_HEADERS = [
  'sku',
  'category_en',
  'category_hr',
  'category_fr',
  'category_de',
  'category_pl',
  'name_en',
  'name_hr',
  'name_fr',
  'name_de',
  'name_pl',
  'description_en',
  'description_hr',
  'description_fr',
  'description_de',
  'description_pl',
  'price',
  'available',
  'featured',
  'featured_rank',
  'promo_price',
  'promo_label_en',
  'promo_label_hr',
  'promo_label_fr',
  'promo_label_de',
  'promo_label_pl',
  'promo_starts',
  'promo_ends',
  'stock_mode',
  'stock_count',
  'sort',
  'image_file',
] as const;

const YES = new Set(['1', 'true', 'yes', 'y', 'da']);
const NO = new Set(['0', 'false', 'no', 'n', 'ne', '']);

export interface CsvIssue {
  row: number;
  column: string;
  code: string;
  message: string;
}

export interface ParsedProduct {
  row: number;
  sku: string;
  category: I18nMap;
  name: I18nMap;
  description: I18nMap;
  priceMinor: number;
  available: boolean;
  featured: boolean;
  featuredRank: number;
  promoPriceMinor: number | null;
  promoLabel: I18nMap;
  promoStarts: string;
  promoEnds: string;
  stockMode: 'none' | 'count';
  stockCount: number | null;
  sort: number;
  imageFile: string;
  errors: CsvIssue[];
  warnings: CsvIssue[];
}

export function neutraliseFormula(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

export function restoreFormula(value: string): string {
  if (value.startsWith("'") && /^[=+\-@\t\r]/.test(value.slice(1))) return value.slice(1);
  return value;
}

export function parseDecimalMinor(raw: string, digits = 2): number | null {
  const text = raw.trim().replace(/\s/g, '');
  if (!text) return null;
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  const normalised =
    lastComma >= 0 && lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(normalised)) return null;
  const [whole, frac = ''] = normalised.split('.');
  if (frac.length > digits) return null;
  const scale = 10 ** digits;
  const fraction = Number((frac + '0'.repeat(digits)).slice(0, digits) || '0');
  return Number(whole) * scale + fraction;
}

export function toCsv(rows: Record<string, string>[]): string {
  const lines = [CSV_HEADERS.join(',')];
  for (const row of rows) {
    lines.push(CSV_HEADERS.map((header) => csvCell(neutraliseFormula(row[header] ?? ''))).join(','));
  }
  return `\uFEFF${lines.join('\n')}\n`;
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export function parseProductCsv(text: string, digits = 2): ParsedProduct[] {
  const stripped = text.replace(/^\uFEFF/, '');
  const headerLine = stripped.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const commas = (headerLine.match(/,/g) ?? []).length;
  const semis = (headerLine.match(/;/g) ?? []).length;
  const delimiter = semis > commas ? ';' : ',';
  const records = parse(stripped, {
    columns: (headers: string[]) => headers.map((header) => header.trim().toLowerCase()),
    delimiter,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  }) as Record<string, string>[];
  return records.map((record, index) => parseRecord(record, index + 2, digits));
}

function bool(value: string | undefined, fallback: boolean): boolean | null {
  const text = (value ?? '').trim().toLowerCase();
  if (!text) return fallback;
  if (YES.has(text)) return true;
  if (NO.has(text)) return false;
  return null;
}

function mapOf(record: Record<string, string>, prefix: string): I18nMap {
  const out: I18nMap = {};
  for (const locale of ['en', 'hr', 'fr', 'de', 'pl'] as const) {
    const value = restoreFormula(record[`${prefix}_${locale}`] ?? '');
    if (value) out[locale] = value;
  }
  return out;
}

function parseRecord(record: Record<string, string>, row: number, digits: number): ParsedProduct {
  const errors: CsvIssue[] = [];
  const warnings: CsvIssue[] = [];
  for (const column of Object.keys(record)) {
    if (!CSV_HEADERS.includes(column as (typeof CSV_HEADERS)[number]) && column) {
      warnings.push({ row, column, code: 'UNKNOWN_COLUMN', message: 'Ignored unknown column' });
    }
  }
  const name = mapOf(record, 'name');
  if (!name.en && !name.hr) {
    errors.push({ row, column: 'name_en', code: 'NAME_REQUIRED', message: 'name_en or the venue language name is required' });
  }
  const price = parseDecimalMinor(record.price ?? '', digits);
  if (price == null) errors.push({ row, column: 'price', code: 'PRICE', message: 'Price is required and must be a positive amount' });
  const available = bool(record.available, true);
  if (available == null) errors.push({ row, column: 'available', code: 'BOOLEAN', message: 'Unrecognised boolean' });
  const featured = bool(record.featured, false);
  if (featured == null) errors.push({ row, column: 'featured', code: 'BOOLEAN', message: 'Unrecognised boolean' });
  const promoRaw = (record.promo_price ?? '').trim();
  const promoPrice = promoRaw ? parseDecimalMinor(promoRaw, digits) : null;
  if (promoRaw && promoPrice == null) {
    errors.push({ row, column: 'promo_price', code: 'PRICE', message: 'Promo price is not a number' });
  }
  const stockMode = (record.stock_mode ?? 'none').trim() || 'none';
  if (stockMode !== 'none' && stockMode !== 'count') {
    errors.push({ row, column: 'stock_mode', code: 'STOCK_MODE', message: 'stock_mode must be none or count' });
  }
  const stockCount = (record.stock_count ?? '').trim() ? Number(record.stock_count) : null;
  if (stockMode === 'count' && (stockCount == null || !Number.isInteger(stockCount) || stockCount < 0)) {
    errors.push({ row, column: 'stock_count', code: 'STOCK_COUNT', message: 'stock_count is required' });
  }
  return {
    row,
    sku: restoreFormula(record.sku ?? '').trim(),
    category: mapOf(record, 'category'),
    name,
    description: mapOf(record, 'description'),
    priceMinor: price ?? 0,
    available: available ?? true,
    featured: featured ?? false,
    featuredRank: Number(record.featured_rank || 0) || 0,
    promoPriceMinor: promoPrice,
    promoLabel: mapOf(record, 'promo_label'),
    promoStarts: record.promo_starts ?? '',
    promoEnds: record.promo_ends ?? '',
    stockMode: stockMode === 'count' ? 'count' : 'none',
    stockCount,
    sort: Number(record.sort || 0) || 0,
    imageFile: record.image_file ?? '',
    errors,
    warnings,
  };
}

export function parseIso(value: string, timeZone: string): number | null {
  if (!value.trim()) return null;
  const hasZone = /([zZ]|[+-]\d{2}:\d{2})$/.test(value);
  if (hasZone) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : time;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0));
  const offset = zoneOffset(utc, timeZone);
  return utc - offset;
}

function zoneOffset(utc: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utc));
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(pick('year'), pick('month') - 1, pick('day'), pick('hour'), pick('minute'), pick('second'));
  return asUtc - utc;
}
