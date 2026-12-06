import type { DB } from '../db/index.js';
import type { CatalogService } from './catalog.js';
import type { OrderingService } from './ordering.js';
import type { SettingsService } from './settings.js';

const MENU: { category: { en: string; hr: string }; items: { en: string; hr: string; price: number }[] }[] = [
  {
    category: { en: 'Drinks', hr: 'Pića' },
    items: [
      { en: 'Mineral water', hr: 'Mineralna voda', price: 200 },
      { en: 'Draft beer', hr: 'Točeno pivo', price: 350 },
      { en: 'House wine', hr: 'Kućno vino', price: 400 },
    ],
  },
  {
    category: { en: 'Food', hr: 'Hrana' },
    items: [
      { en: 'Čevapi', hr: 'Čevapi', price: 900 },
      { en: 'French fries', hr: 'Pomfrit', price: 400 },
    ],
  },
];

export function seedDemo(db: DB, catalog: CatalogService, ordering: OrderingService): { products: number; tables: number } {
  let products = 0;
  const existing = db.prepare('SELECT count(*) AS n FROM products').get() as { n: number };
  if (existing.n === 0) {
    for (const group of MENU) {
      const categoryId = catalog.saveCategory(group.category, products);
      for (const item of group.items) {
        catalog.create({
          name: { en: item.en, hr: item.hr },
          priceMinor: item.price,
          category_id: categoryId,
          available: 1,
        });
        products += 1;
      }
    }
  }
  let tables = 0;
  const tableCount = db.prepare('SELECT count(*) AS n FROM tables').get() as { n: number };
  if (tableCount.n === 0) {
    for (let index = 1; index <= 8; index += 1) {
      ordering.createFloorTable(String(index), 4);
      tables += 1;
    }
  }
  return { products, tables };
}

export function onboarding(db: DB, settings: SettingsService): { id: string; done: boolean }[] {
  const staff = db.prepare(`SELECT count(*) AS n FROM staff WHERE role != 'owner' AND active = 1`).get() as { n: number };
  const roots = db.prepare('SELECT count(*) AS n FROM library_roots').get() as { n: number };
  const products = db.prepare('SELECT count(*) AS n FROM products WHERE archived = 0').get() as { n: number };
  const tables = db.prepare('SELECT count(*) AS n FROM tables WHERE active = 1').get() as { n: number };
  const event = db.prepare(`SELECT settings_snapshot FROM parties WHERE status = 'active' LIMIT 1`).get() as
    | { settings_snapshot: string | null }
    | undefined;
  return [
    { id: 'venue', done: settings.get('venue_name').trim().length > 0 },
    { id: 'staff', done: staff.n > 0 },
    { id: 'library', done: roots.n > 0 },
    { id: 'menu', done: products.n > 0 },
    { id: 'tables', done: tables.n > 0 },
    { id: 'event', done: Boolean(event?.settings_snapshot) },
  ];
}
