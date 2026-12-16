import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { deriveTableState, type Bubble } from './derive-table.js';
import type { LiveHub } from './hub.js';
import type { LedgerService } from './ledger.js';

const ITEM_KINDS = new Set(['bar', 'stage', 'dj', 'entrance', 'wc', 'wall', 'label', 'plant', 'door', 'window', 'umbrella', 'sofa', 'kitchen']);

interface LayoutTable {
  id?: number;
  label: string;
  seats: number;
  shape: 'rect' | 'round' | 'square';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

interface LayoutZone {
  id?: number;
  name: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LayoutItem {
  id?: number;
  kind: string;
  label?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  color?: string;
}

export class FloorService {
  constructor(
    private readonly db: DB,
    private readonly ledger: LedgerService,
    private readonly hub: LiveHub,
  ) {}

  plans() {
    return this.db.prepare('SELECT * FROM floor_plans WHERE archived = 0 ORDER BY sort, id').all();
  }

  createPlan(name: string): number {
    const count = this.db.prepare('SELECT count(*) AS n FROM floor_plans WHERE archived = 0').get() as { n: number };
    const area = /outdoor/i.test(name) ? 'outdoor' : 'indoor';
    const info = this.db
      .prepare('INSERT INTO floor_plans(name, sort, area) VALUES (?, ?, ?)')
      .run(name, count.n, area);
    return Number(info.lastInsertRowid);
  }

  ensureAreas(): void {
    const rows = this.db.prepare(`SELECT area FROM floor_plans WHERE archived = 0`).all() as { area: string }[];
    if (!rows.some((row) => row.area === 'indoor')) this.createPlan('Indoor');
    if (!rows.some((row) => row.area === 'outdoor')) this.createPlan('Outdoor');
  }

  nextFreeLabel(): string {
    const rows = this.db.prepare(`SELECT label FROM tables WHERE kind = 'floor' AND active = 1`).all() as {
      label: string;
    }[];
    const used = new Set(rows.map((row) => row.label));
    for (let n = 1; n < 10_000; n += 1) {
      if (!used.has(String(n))) return String(n);
    }
    return String(Date.now());
  }

  saveLayout(
    planId: number,
    baseRev: number,
    body: { tables: LayoutTable[]; zones: LayoutZone[]; items: LayoutItem[] },
  ): { rev: number; plan: unknown; zones: unknown; items: unknown; tables: unknown } {
    const plan = this.db.prepare('SELECT * FROM floor_plans WHERE id = ?').get(planId) as
      | { id: number; width: number; height: number; layout_rev: number }
      | undefined;
    if (!plan) throw new HttpError(404, 'NOT_FOUND', 'Floor plan not found');
    if (plan.layout_rev !== baseRev) throw new HttpError(409, 'STALE_REV', 'The floor plan changed; reload it');
    const labels = new Set<string>();
    for (const table of body.tables) {
      if (!table || typeof table.label !== 'string' || !table.label.trim()) {
        throw new HttpError(400, 'VALIDATION', 'Each table needs a label');
      }
      const key = table.label.trim().toLocaleLowerCase('hr');
      if (labels.has(key)) {
        throw new HttpError(400, 'VALIDATION', 'Table labels must be unique');
      }
      labels.add(key);
      if (table.x < 0 || table.y < 0 || table.x + table.w > plan.width || table.y + table.h > plan.height) {
        throw new HttpError(400, 'VALIDATION', 'A table is outside the plan');
      }
    }
    const taken = this.db
      .prepare(
        `SELECT label FROM tables WHERE kind = 'floor' AND active = 1 AND (floor_plan_id IS NULL OR floor_plan_id != ?)`,
      )
      .all(planId) as { label: string }[];
    const takenKeys = new Set(taken.map((row) => row.label.trim().toLocaleLowerCase('hr')));
    for (const table of body.tables) {
      if (takenKeys.has(table.label.trim().toLocaleLowerCase('hr'))) {
        throw new HttpError(409, 'LABEL_TAKEN', 'That table number is already used', { label: table.label });
      }
    }
    const keepIds = new Set(body.tables.map((table) => table.id).filter((id): id is number => typeof id === 'number'));
    const existing = this.db
      .prepare(`SELECT id FROM tables WHERE floor_plan_id = ? AND active = 1`)
      .all(planId) as { id: number }[];
    for (const row of existing) {
      if (keepIds.has(row.id)) continue;
      const open = this.db
        .prepare(`SELECT 1 FROM table_sessions WHERE table_id = ? AND status IN ('pending_open','open')`)
        .get(row.id);
      if (open) throw new HttpError(409, 'TABLE_IN_USE', 'Close that table before removing it from the plan', { tableId: row.id });
    }
    const run = this.db.transaction(() => {
      this.db.prepare('DELETE FROM zones WHERE floor_plan_id = ?').run(planId);
      this.db.prepare('DELETE FROM floor_items WHERE floor_plan_id = ?').run(planId);
      const zone = this.db.prepare(
        'INSERT INTO zones(floor_plan_id, name, color, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const item of body.zones) zone.run(planId, item.name, item.color, item.x, item.y, item.w, item.h);
      const decor = this.db.prepare(
        'INSERT INTO floor_items(floor_plan_id, kind, label, x, y, w, h, rotation, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const item of body.items) {
        if (!ITEM_KINDS.has(item.kind)) throw new HttpError(400, 'VALIDATION', 'Unknown floor object');
        decor.run(planId, item.kind, item.label ?? null, item.x, item.y, item.w, item.h, item.rotation, item.color ?? null);
      }
      const update = this.db.prepare(
        `UPDATE tables SET floor_plan_id = ?, label = ?, seats = ?, shape = ?, x = ?, y = ?, w = ?, h = ?, rotation = ?, zone_id = ?, active = 1 WHERE id = ?`,
      );
      for (const table of body.tables) {
        if (!table.id) {
          this.db
            .prepare(
              `INSERT INTO tables(label, seats, kind, qr_token, active, created_at, floor_plan_id, shape, x, y, w, h, rotation)
               VALUES (?, ?, 'floor', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              table.label.trim(),
              table.seats,
              crypto.randomUUID().replaceAll('-', ''),
              Date.now(),
              planId,
              table.shape === 'round' ? 'round' : 'rect',
              table.x,
              table.y,
              table.shape === 'square' ? Math.max(table.w, table.h) : table.w,
              table.shape === 'square' ? Math.max(table.w, table.h) : table.h,
              table.rotation,
            );
          continue;
        }
        update.run(
          planId,
          table.label.trim(),
          table.seats,
          table.shape === 'round' ? 'round' : 'rect',
          table.x,
          table.y,
          table.shape === 'square' ? Math.max(table.w, table.h) : table.w,
          table.shape === 'square' ? Math.max(table.w, table.h) : table.h,
          table.rotation,
          this.zoneFor(planId, table.x + table.w / 2, table.y + table.h / 2),
          table.id,
        );
      }
      for (const row of existing) {
        if (keepIds.has(row.id)) continue;
        this.db.prepare(`UPDATE tables SET active = 0, floor_plan_id = NULL WHERE id = ?`).run(row.id);
      }
      this.db.prepare('UPDATE floor_plans SET layout_rev = layout_rev + 1 WHERE id = ?').run(planId);
    });
    run();
    const live = this.live(planId);
    const rev = (live.plan as { layout_rev: number }).layout_rev;
    this.hub.broadcast({ type: 'floor.layout.updated', planId, rev }, 'staff');
    return { rev, ...live };
  }

  publish(planId: number): void {
    const plan = this.db.prepare('SELECT layout_rev FROM floor_plans WHERE id = ?').get(planId) as { layout_rev: number } | undefined;
    if (!plan) throw new HttpError(404, 'NOT_FOUND', 'Floor plan not found');
    this.hub.broadcast({ type: 'floor.layout.updated', planId, rev: plan.layout_rev }, 'staff');
  }

  browse() {
    this.ensureAreas();
    const plans = this.plans() as {
      id: number;
      name: string;
      area: string;
      width: number;
      height: number;
      layout_rev: number;
    }[];
    return {
      plans: plans.map((plan) => {
        const live = this.live(plan.id);
        const tables = live.tables as {
          id: number;
          label: string;
          seats: number;
          shape: string;
          x: number;
          y: number;
          w: number;
          h: number;
          rotation?: number;
          state: string;
        }[];
        return {
          id: plan.id,
          name: plan.name,
          area: plan.area,
          width: plan.width,
          height: plan.height,
          rev: plan.layout_rev,
          items: live.items,
          tables: tables.map((table) => ({
            id: table.id,
            label: table.label,
            seats: table.seats,
            shape: table.shape,
            x: table.x,
            y: table.y,
            w: table.w,
            h: table.h,
            rotation: table.rotation ?? 0,
            state: table.state,
          })),
        };
      }),
    };
  }

  live(planId: number) {
    const tables = this.db
      .prepare('SELECT * FROM tables WHERE floor_plan_id = ? AND active = 1')
      .all(planId) as {
      id: number;
      label: string;
      seats: number;
      x: number;
      y: number;
      w: number;
      h: number;
      shape: string;
    }[];
    return {
      plan: this.db.prepare('SELECT * FROM floor_plans WHERE id = ?').get(planId),
      zones: this.db.prepare('SELECT * FROM zones WHERE floor_plan_id = ?').all(planId),
      items: this.db.prepare('SELECT * FROM floor_items WHERE floor_plan_id = ?').all(planId),
      tables: tables.map((table) => ({ ...table, ...this.tablePatch(table.id) })),
    };
  }

  tablePatch(tableId: number) {
    const session = this.db
      .prepare(`SELECT * FROM table_sessions WHERE table_id = ? AND status IN ('pending_open','open') ORDER BY id DESC LIMIT 1`)
      .get(tableId) as { id: number; status: string } | undefined;
    const orders = session
      ? (this.db
          .prepare(`SELECT status FROM orders WHERE table_session_id = ? AND status IN ('new','accepted')`)
          .all(session.id) as { status: string }[])
      : [];
    const tab = session
      ? (this.db.prepare(`SELECT id, status FROM tabs WHERE table_session_id = ? AND kind = 'table'`).get(session.id) as
          | { id: number; status: string }
          | undefined)
      : undefined;
    const notes = session
      ? (this.db
          .prepare(`SELECT id, type FROM notifications WHERE table_session_id = ? AND resolved_at IS NULL ORDER BY id DESC`)
          .all(session.id) as Bubble[])
      : [];
    const derived = deriveTableState({
      open: Boolean(session),
      billRequested: tab?.status === 'bill_requested',
      newOrders: orders.filter((order) => order.status === 'new').length,
      acceptedOrders: orders.filter((order) => order.status === 'accepted').length,
      balanceMinor: tab ? this.ledger.balance(tab.id) : 0,
      notifications: notes,
    });
    return { tableId, sessionId: session?.id ?? null, ...derived };
  }

  broadcastPatch(tableId: number): void {
    const patch = this.tablePatch(tableId);
    this.hub.broadcast(
      {
        type: 'floor.table.patch',
        tableId,
        state: patch.state,
        openOrders: patch.openOrders,
        newOrders: patch.newOrders,
        tabValueMinor: patch.tabValueMinor,
        bubbles: patch.bubbles.map((bubble) => bubble.type),
      },
      'staff',
    );
  }

  private zoneFor(planId: number, x: number, y: number): number | null {
    const zones = this.db.prepare('SELECT id, x, y, w, h FROM zones WHERE floor_plan_id = ?').all(planId) as {
      id: number;
      x: number;
      y: number;
      w: number;
      h: number;
    }[];
    return zones.find((zone) => x >= zone.x && y >= zone.y && x <= zone.x + zone.w && y <= zone.y + zone.h)?.id ?? null;
  }
}
