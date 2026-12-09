import { randomBytes } from 'node:crypto';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import type { CatalogService } from './catalog.js';
import type { LiveHub } from './hub.js';
import type { LedgerActor, LedgerService } from './ledger.js';
import type { NotificationService } from './notifications.js';
import { currentParty, readModules } from './party.js';
import { canManageTable, type Actor } from './permissions.js';
import { effectivePrice } from './schedule.js';
import type { SettingsService } from './settings.js';

export class OrderingService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly ledger: LedgerService,
    private readonly catalog: CatalogService,
    private readonly hub: LiveHub,
    private readonly audit: AuditLog,
    private readonly notifications: NotificationService,
  ) {}

  private partyId(): string {
    const party = currentParty(this.db);
    if (!party || party.lifecycle !== 'active') throw new HttpError(403, 'EVENT_CLOSED', 'Ordering is closed');
    if (!readModules(party.modules).ordering) throw new HttpError(403, 'FORBIDDEN', 'Ordering is off for this event');
    return party.id;
  }

  listTables() {
    const party = currentParty(this.db);
    const tables = this.db.prepare(`SELECT * FROM tables WHERE active = 1 ORDER BY label`).all() as {
      id: number;
      label: string;
      seats: number;
      kind: string;
      qr_token: string;
      party_id: string | null;
    }[];
    return tables
      .filter((table) => table.kind === 'floor' || !party || table.party_id === party.id)
      .map((table) => {
        const session = party ? this.openSession(party.id, table.id) : undefined;
        return {
          id: table.id,
          label: table.label,
          seats: table.seats,
          kind: table.kind,
          qrToken: table.qr_token,
          free: !session,
          sessionId: session?.id ?? null,
          status: session?.status ?? 'free',
        };
      });
  }

  resolveQr(token: string) {
    const table = this.db.prepare('SELECT * FROM tables WHERE qr_token = ? AND active = 1').get(token) as
      | { id: number; label: string }
      | undefined;
    if (!table) throw new HttpError(404, 'NOT_FOUND', 'Unknown table');
    const party = currentParty(this.db);
    const session = party ? this.openSession(party.id, table.id) : undefined;
    return { tableId: table.id, label: table.label, state: session ? session.status : 'free', sessionId: session?.id ?? null };
  }

  open(actor: Actor, input: { tableId?: number; qrToken?: string }): { sessionId: number; role: string; status: string } {
    const partyId = this.partyId();
    if (!actor.userId) throw new HttpError(401, 'UNAUTHORIZED', 'Join the party first');
    this.leaveActive(actor.userId);
    const table = input.qrToken
      ? (this.db.prepare('SELECT * FROM tables WHERE qr_token = ? AND active = 1').get(input.qrToken) as { id: number } | undefined)
      : (this.db.prepare('SELECT * FROM tables WHERE id = ? AND active = 1').get(input.tableId ?? 0) as { id: number } | undefined);
    if (!table) throw new HttpError(404, 'NOT_FOUND', 'Unknown table');
    const existing = this.openSession(partyId, table.id);
    if (!existing) return this.becomeHost(partyId, table.id, actor.userId);
    return this.join(actor, existing.id);
  }

  adhoc(actor: Actor, name: string, seats?: number): { sessionId: number } {
    if (!actor.userId) throw new HttpError(401, 'UNAUTHORIZED', 'Join the party first');
    if (!actor.staffId && !this.settings.event('guest_can_create_tables')) {
      throw new HttpError(403, 'FORBIDDEN', 'Guests cannot create tables');
    }
    const partyId = this.partyId();
    this.leaveActive(actor.userId);
    const info = this.db
      .prepare(
        `INSERT INTO tables(label, seats, kind, party_id, qr_token, active, created_at) VALUES (?, ?, 'adhoc', ?, ?, 1, ?)`,
      )
      .run(name, seats ?? 4, partyId, randomBytes(9).toString('hex'), Date.now());
    const opened = this.becomeHost(partyId, Number(info.lastInsertRowid), actor.userId);
    return { sessionId: opened.sessionId };
  }

  join(actor: Actor, sessionId: number): { sessionId: number; role: string; status: string } {
    if (!actor.userId) throw new HttpError(401, 'UNAUTHORIZED', 'Join the party first');
    const session = this.session(sessionId);
    if (session.status === 'closed') throw new HttpError(409, 'CONFLICT', 'That table is closed');
    this.leaveActive(actor.userId);
    if (session.join_mode === 'staff_only' && !actor.staffId) {
      throw new HttpError(403, 'FORBIDDEN', 'Staff seat guests at this table');
    }
    const status = session.join_mode === 'open' || actor.staffId ? 'approved' : 'pending';
    this.db
      .prepare(
        `INSERT INTO table_members(table_session_id, user_id, role, status, requested_at, decided_at)
         VALUES (?, ?, 'member', ?, ?, ?)`,
      )
      .run(sessionId, actor.userId, status, Date.now(), status === 'approved' ? Date.now() : null);
    if (status === 'pending') {
      this.notifications.emit('join.table', 'attention', { sessionId, userId: actor.userId }, sessionId, actor.userId);
    }
    this.hub.broadcast({ type: 'table.members.updated', tableSessionId: sessionId }, 'staff');
    return { sessionId, role: 'member', status };
  }

  decideMember(actor: Actor, sessionId: number, userId: string, action: 'approve' | 'deny' | 'remove' | 'promote'): void {
    const session = this.session(sessionId);
    if (!canManageTable(actor, session.host_user_id, this.settings)) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the table host or staff can do that');
    }
    const now = Date.now();
    if (action === 'approve' || action === 'deny') {
      const status = action === 'approve' ? 'approved' : 'denied';
      this.db
        .prepare(
          `UPDATE table_members SET status = ?, decided_at = ?, decided_by_user = ?, decided_by_staff = ? WHERE table_session_id = ? AND user_id = ?`,
        )
        .run(status, now, actor.staffId ? null : actor.userId, actor.staffId, sessionId, userId);
    } else if (action === 'remove') {
      this.db
        .prepare(`UPDATE table_members SET status = 'removed', decided_at = ? WHERE table_session_id = ? AND user_id = ?`)
        .run(now, sessionId, userId);
    } else {
      this.db.prepare(`UPDATE table_members SET role = 'member' WHERE table_session_id = ? AND role = 'host'`).run(sessionId);
      this.db
        .prepare(`UPDATE table_members SET role = 'host', status = 'approved' WHERE table_session_id = ? AND user_id = ?`)
        .run(sessionId, userId);
      this.db.prepare('UPDATE table_sessions SET host_user_id = ? WHERE id = ?').run(userId, sessionId);
    }
    this.hub.broadcast({ type: 'table.members.updated', tableSessionId: sessionId }, 'staff');
    this.hub.send(userId, { type: 'table.members.updated', tableSessionId: sessionId });
  }

  leave(userId: string, sessionId: number): void {
    const session = this.session(sessionId);
    this.db
      .prepare(`UPDATE table_members SET status = 'left', decided_at = ? WHERE table_session_id = ? AND user_id = ? AND status = 'approved'`)
      .run(Date.now(), sessionId, userId);
    if (session.host_user_id === userId) this.succeedHost(sessionId, userId);
  }

  setJoinMode(actor: Actor, sessionId: number, joinMode: 'approve_by_host' | 'open' | 'staff_only'): void {
    const session = this.session(sessionId);
    if (!canManageTable(actor, session.host_user_id, this.settings)) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the table host or staff can do that');
    }
    this.db.prepare('UPDATE table_sessions SET join_mode = ? WHERE id = ?').run(joinMode, sessionId);
  }

  myTable(userId: string) {
    const row = this.db
      .prepare(
        `SELECT tm.table_session_id, tm.role, tm.status, ts.table_id, t.label, ts.host_user_id, ts.join_mode, ts.status AS session_status
         FROM table_members tm
         JOIN table_sessions ts ON ts.id = tm.table_session_id
         JOIN tables t ON t.id = ts.table_id
         WHERE tm.user_id = ? AND tm.status IN ('pending','approved') AND ts.status != 'closed'
         LIMIT 1`,
      )
      .get(userId) as
      | {
          table_session_id: number;
          role: string;
          status: string;
          label: string;
          host_user_id: string | null;
          join_mode: string;
          session_status: string;
        }
      | undefined;
    if (!row) return null;
    const members = this.db
      .prepare(
        `SELECT tm.user_id, tm.role, tm.status, u.nickname FROM table_members tm JOIN users u ON u.id = tm.user_id
         WHERE tm.table_session_id = ? AND tm.status IN ('pending','approved')`,
      )
      .all(row.table_session_id) as { user_id: string; role: string; status: string; nickname: string }[];
    const tab = this.db
      .prepare(`SELECT id, status FROM tabs WHERE table_session_id = ? AND kind = 'table'`)
      .get(row.table_session_id) as { id: number; status: string } | undefined;
    return {
      sessionId: row.table_session_id,
      label: row.label,
      role: row.role,
      status: row.status,
      sessionStatus: row.session_status,
      joinMode: row.join_mode,
      hostUserId: row.host_user_id,
      members: members.map((member) => ({
        userId: member.user_id,
        nickname: member.nickname,
        role: member.role,
        status: member.status,
      })),
      tabId: tab?.id ?? null,
      tabStatus: tab?.status ?? null,
      balanceMinor: tab ? this.ledger.balance(tab.id) : 0,
    };
  }

  place(actor: Actor, input: { tableSessionId?: number; note?: string; items: { productId: number; qty: number; note?: string }[] }, idempotencyKey: string | null): { orderId: number; totalMinor: number } {
    const partyId = this.partyId();
    if (!actor.userId && !actor.staffId) throw new HttpError(401, 'UNAUTHORIZED', 'Join the party first');
    let session = input.tableSessionId ? this.session(input.tableSessionId) : undefined;
    if (!session && actor.userId) {
      const seated = this.db
        .prepare(
          `SELECT ts.id FROM table_members tm
           JOIN table_sessions ts ON ts.id = tm.table_session_id
           WHERE tm.user_id = ? AND tm.status = 'approved' AND ts.status = 'open'
           ORDER BY ts.id DESC LIMIT 1`,
        )
        .get(actor.userId) as { id: number } | undefined;
      if (seated) session = this.session(seated.id);
    }
    if (session && session.status !== 'open') throw new HttpError(409, 'CONFLICT', 'That table is not open');
    if (!session && !this.settings.event('allow_ordering_without_table') && !actor.staffId) {
      throw new HttpError(403, 'FORBIDDEN', 'Join a table before ordering');
    }
    if (session && actor.userId && !actor.staffId) {
      const member = this.db
        .prepare(
          `SELECT status FROM table_members WHERE table_session_id = ? AND user_id = ?`,
        )
        .get(session.id, actor.userId) as { status: string } | undefined;
      if (member?.status !== 'approved') throw new HttpError(403, 'NOT_A_MEMBER', 'You are not at this table');
    }
    const zone = this.settings.get('timezone');
    const now = Date.now();
    const merged = new Map<number, number>();
    for (const item of input.items) merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.qty);
    const lines = input.items.map((item) => {
      const product = this.catalog.product(item.productId);
      if (product.archived || product.available !== 1) throw new HttpError(409, 'STOCK', 'That item is sold out');
      const asked = merged.get(item.productId) ?? item.qty;
      if (product.stock_mode === 'count' && product.stock_count != null && asked > product.stock_count) {
        throw new HttpError(409, 'STOCK', 'Not enough in stock', {
          productId: product.id,
          available: product.stock_count,
          requested: asked,
        });
      }
      const price = effectivePrice(product, now, zone);
      return { product, qty: item.qty, note: item.note ?? null, unit: price.priceMinor, promo: price.promo };
    });
    const total = lines.reduce((sum, line) => sum + line.unit * line.qty, 0);
    const userId = actor.userId;
    const tabId = session ? this.ledger.tableTab(partyId, session.id) : this.ledger.personTab(partyId, userId ?? '');
    const limit = this.settings.get('tab_credit_limit_minor');
    if (limit != null && this.ledger.balance(tabId) + total > limit) {
      throw new HttpError(409, 'TAB_LIMIT', 'The tab is at its limit');
    }
    const seats = session
      ? (this.db.prepare('SELECT seats FROM tables WHERE id = ?').get(session.table_id) as { seats: number })
      : null;
    if (seats && this.settings.get('enforce_seats')) {
      const members = this.db
        .prepare(`SELECT count(*) AS n FROM table_members WHERE table_session_id = ? AND status = 'approved'`)
        .get(session!.id) as { n: number };
      if (members.n > seats.seats) throw new HttpError(409, 'TABLE_FULL', 'This table is full');
    }
    const actorRef: LedgerActor = { type: actor.staffId ? actor.role : 'guest', id: actor.staffId ?? actor.userId };
    const autoAccept = !this.settings.event('orders_require_accept') || Boolean(actor.staffId);
    const run = this.db.transaction(() => {
      for (const line of lines) this.catalog.decrementStock(line.product.id, line.qty);
      const info = this.db
        .prepare(
          `INSERT INTO orders(party_id, tab_id, table_session_id, user_id, placed_by_staff, status, note, total_minor, created_at, accepted_at, accepted_by, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          partyId,
          tabId,
          session?.id ?? null,
          userId,
          actor.staffId,
          autoAccept ? 'accepted' : 'new',
          input.note ?? null,
          total,
          now,
          autoAccept ? now : null,
          autoAccept ? actor.staffId : null,
          idempotencyKey,
        );
      const orderId = Number(info.lastInsertRowid);
      const insert = this.db.prepare(
        `INSERT INTO order_items(order_id, product_id, name_snapshot, unit_price_minor, promo_applied, qty, line_total_minor, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const line of lines) {
        insert.run(orderId, line.product.id, line.product.name_i18n, line.unit, line.promo ? 1 : 0, line.qty, line.unit * line.qty, line.note);
      }
      this.ledger.charge({
        tabId,
        kind: 'order',
        userId,
        refType: 'order',
        refId: String(orderId),
        description: `Order #${orderId}`,
        qty: 1,
        amountMinor: total,
        actor: actorRef,
      });
      const tab = this.db.prepare('SELECT status FROM tabs WHERE id = ?').get(tabId) as { status: string };
      if (tab.status === 'bill_requested') this.ledger.reopenBill(tabId);
      return { orderId, totalMinor: total };
    });
    const created = run();
    this.notifications.emit('order.new', 'attention', { orderId: created.orderId, totalMinor: created.totalMinor }, session?.id, userId);
    this.hub.broadcast(
      { type: 'order.created', orderId: created.orderId, tableSessionId: session?.id ?? null },
      'staff',
    );
    if (userId) this.hub.send(userId, { type: 'order.updated', orderId: created.orderId, status: autoAccept ? 'accepted' : 'new', tableSessionId: session?.id ?? null });
    this.audit.write(actorRef.id, 'order.create', created, { actorType: actorRef.type, actorId: actorRef.id });
    return created;
  }

  transition(orderId: number, action: 'accept' | 'serve' | 'cancel', actor: LedgerActor, reason?: string): void {
    const order = this.order(orderId);
    const now = Date.now();
    if (action === 'cancel') {
      if (!reason) throw new HttpError(400, 'VALIDATION', 'A reason is required');
      if (order.status === 'served' || order.status === 'cancelled') throw new HttpError(409, 'CONFLICT', 'That order cannot be cancelled');
      if (actor.type === 'guest' && (order.user_id !== actor.id || order.status !== 'new')) {
        throw new HttpError(403, 'FORBIDDEN', 'You can only cancel your own new order');
      }
      if (actor.type === 'waiter') {
        const charge = this.db
          .prepare(`SELECT id, created_by FROM charges WHERE ref_type = 'order' AND ref_id = ? AND voided_at IS NULL`)
          .get(String(orderId)) as { id: number; created_by: string | null } | undefined;
        const own = charge?.created_by === actor.id || order.placed_by_staff === actor.id;
        if (order.status === 'served' || !own) {
          throw new HttpError(403, 'FORBIDDEN', 'You can only void your own entries');
        }
      }
      const run = this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE orders SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?`,
          )
          .run(now, actor.id, reason, orderId);
        const charge = this.db
          .prepare(`SELECT id FROM charges WHERE ref_type = 'order' AND ref_id = ? AND voided_at IS NULL`)
          .get(String(orderId)) as { id: number } | undefined;
        if (charge) this.ledger.voidCharge(charge.id, actor, reason);
        const items = this.db.prepare('SELECT product_id, qty, delivered_qty FROM order_items WHERE order_id = ?').all(orderId) as {
          product_id: number;
          qty: number;
          delivered_qty: number | null;
        }[];
        for (const item of items) this.catalog.restock(item.product_id, item.delivered_qty ?? item.qty);
      });
      run();
    } else if (action === 'accept') {
      if (order.status !== 'new') throw new HttpError(409, 'CONFLICT', 'Order is not new');
      this.db.prepare(`UPDATE orders SET status = 'accepted', accepted_at = ?, accepted_by = ? WHERE id = ?`).run(now, actor.id, orderId);
    } else {
      if (order.status !== 'accepted' && order.status !== 'new') throw new HttpError(409, 'CONFLICT', 'Order cannot be served');
      this.db
        .prepare(`UPDATE orders SET status = 'served', served_at = ?, served_by = ?, accepted_at = coalesce(accepted_at, ?) WHERE id = ?`)
        .run(now, actor.id, now, orderId);
    }
    this.hub.broadcast(
      { type: 'order.updated', orderId, status: action === 'accept' ? 'accepted' : action === 'serve' ? 'served' : 'cancelled', tableSessionId: order.table_session_id },
      'staff',
    );
    if (order.user_id) {
      this.hub.send(order.user_id, {
        type: 'order.updated',
        orderId,
        status: action === 'accept' ? 'accepted' : action === 'serve' ? 'served' : 'cancelled',
        tableSessionId: order.table_session_id,
      });
    }
  }

  deliver(orderId: number, lines: { itemId: number; qty: number }[], actor: LedgerActor): { totalMinor: number } {
    const order = this.order(orderId);
    if (order.status === 'cancelled') throw new HttpError(409, 'CONFLICT', 'That order is cancelled');
    if (actor.type === 'guest') throw new HttpError(403, 'FORBIDDEN', 'Staff record what was delivered');
    const now = Date.now();
    const run = this.db.transaction(() => {
      const items = this.db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId) as {
        id: number;
        product_id: number;
        qty: number;
        delivered_qty: number | null;
        unit_price_minor: number;
      }[];
      let total = 0;
      for (const item of items) {
        const spec = lines.find((line) => line.itemId === item.id);
        const delivered = spec ? spec.qty : (item.delivered_qty ?? item.qty);
        if (!Number.isInteger(delivered) || delivered < 0 || delivered > item.qty) {
          throw new HttpError(400, 'VALIDATION', 'Delivered quantity is out of range');
        }
        const previous = item.delivered_qty == null ? item.qty : item.delivered_qty;
        const delta = previous - delivered;
        if (delta > 0) this.catalog.restock(item.product_id, delta);
        if (delta < 0) this.catalog.decrementStock(item.product_id, -delta);
        this.db
          .prepare('UPDATE order_items SET delivered_qty = ?, line_total_minor = ? WHERE id = ?')
          .run(delivered, item.unit_price_minor * delivered, item.id);
        total += item.unit_price_minor * delivered;
      }
      this.db
        .prepare(
          `UPDATE orders SET total_minor = ?, served_at = coalesce(served_at, ?), served_by = coalesce(served_by, ?),
           status = 'served' WHERE id = ?`,
        )
        .run(total, now, actor.id, orderId);
      const charge = this.db
        .prepare(`SELECT id, amount_minor FROM charges WHERE ref_type = 'order' AND ref_id = ? AND voided_at IS NULL`)
        .get(String(orderId)) as { id: number; amount_minor: number } | undefined;
      if (charge && charge.amount_minor !== total) {
        this.ledger.voidCharge(charge.id, actor, 'partial delivery');
        if (total > 0) {
          this.ledger.charge({
            tabId: order.tab_id,
            kind: 'order',
            userId: order.user_id,
            refType: 'order',
            refId: String(orderId),
            description: `Order #${orderId} delivered`,
            qty: 1,
            amountMinor: total,
            actor,
          });
        }
      }
      return total;
    });
    const totalMinor = run();
    this.hub.broadcast(
      { type: 'order.updated', orderId, status: 'served', tableSessionId: order.table_session_id },
      'staff',
    );
    if (order.user_id) {
      this.hub.send(order.user_id, {
        type: 'order.updated',
        orderId,
        status: 'served',
        tableSessionId: order.table_session_id,
      });
    }
    return { totalMinor };
  }

  requestBill(actor: Actor, tabId: number): void {
    const tab = this.tab(tabId);
    this.assertCanBill(actor, tab);
    this.ledger.requestBill(tabId, actor.staffId ?? actor.userId ?? 'guest');
    this.notifications.emit('bill.requested', 'urgent', { tabId, balanceMinor: this.ledger.balance(tabId) }, tab.table_session_id, actor.userId);
  }

  cancelBill(actor: Actor, tabId: number): void {
    const tab = this.tab(tabId);
    this.assertCanBill(actor, tab);
    this.ledger.cancelBill(tabId);
  }

  closeTab(actor: Actor, tabId: number): void {
    const tab = this.tab(tabId);
    this.ledger.closeTab(tabId, actor.staffId);
    if (tab.table_session_id) {
      this.db
        .prepare(`UPDATE table_sessions SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?`)
        .run(Date.now(), actor.staffId, tab.table_session_id);
      this.db
        .prepare(`UPDATE table_members SET status = 'left' WHERE table_session_id = ? AND status IN ('pending','approved')`)
        .run(tab.table_session_id);
      this.hub.broadcast({ type: 'table.closed', tableSessionId: tab.table_session_id }, 'staff');
    }
  }

  createFloorTable(label: string, seats: number): number {
    try {
      const info = this.db
        .prepare(`INSERT INTO tables(label, seats, kind, qr_token, active, created_at) VALUES (?, ?, 'floor', ?, 1, ?)`)
        .run(label, seats, randomBytes(9).toString('hex'), Date.now());
      return Number(info.lastInsertRowid);
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new HttpError(409, 'CONFLICT', 'That table name is already used');
      throw error;
    }
  }

  approveOpen(sessionId: number, actor: LedgerActor): void {
    this.db.prepare(`UPDATE table_sessions SET status = 'open' WHERE id = ? AND status = 'pending_open'`).run(sessionId);
    this.audit.write(actor.id, 'table.approve_open', { sessionId }, { actorType: actor.type, actorId: actor.id });
    this.hub.broadcast({ type: 'table.updated', tableSessionId: sessionId }, 'staff');
  }

  moveSession(sessionId: number, toTableId: number): void {
    const target = this.db.prepare('SELECT id FROM tables WHERE id = ? AND active = 1').get(toTableId);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Unknown table');
    const session = this.session(sessionId);
    const occupied = this.openSession(session.party_id, toTableId);
    if (occupied && occupied.id !== sessionId) throw new HttpError(409, 'CONFLICT', 'That table is taken');
    this.db.prepare('UPDATE table_sessions SET table_id = ? WHERE id = ?').run(toTableId, sessionId);
  }

  private becomeHost(partyId: string, tableId: number, userId: string): { sessionId: number; role: string; status: string } {
    const pending = this.settings.event('table_open_requires_staff');
    const info = this.db
      .prepare(
        `INSERT INTO table_sessions(party_id, table_id, host_user_id, status, join_mode, opened_at) VALUES (?, ?, ?, ?, 'approve_by_host', ?)`,
      )
      .run(partyId, tableId, userId, pending ? 'pending_open' : 'open', Date.now());
    const sessionId = Number(info.lastInsertRowid);
    this.db
      .prepare(
        `INSERT INTO table_members(table_session_id, user_id, role, status, requested_at, decided_at) VALUES (?, ?, 'host', 'approved', ?, ?)`,
      )
      .run(sessionId, userId, Date.now(), Date.now());
    if (pending) this.notifications.emit('join.table', 'attention', { sessionId, userId, pendingOpen: true }, sessionId, userId);
    return { sessionId, role: 'host', status: pending ? 'pending_open' : 'open' };
  }

  private leaveActive(userId: string): void {
    const current = this.db
      .prepare(`SELECT table_session_id FROM table_members WHERE user_id = ? AND status IN ('pending','approved')`)
      .get(userId) as { table_session_id: number } | undefined;
    if (!current) return;
    this.leave(userId, current.table_session_id);
  }

  private succeedHost(sessionId: number, leaving: string): void {
    const next = this.db
      .prepare(
        `SELECT user_id FROM table_members WHERE table_session_id = ? AND user_id != ? AND status = 'approved' ORDER BY requested_at LIMIT 1`,
      )
      .get(sessionId, leaving) as { user_id: string } | undefined;
    if (!next) return;
    this.db.prepare(`UPDATE table_members SET role = 'host' WHERE table_session_id = ? AND user_id = ?`).run(sessionId, next.user_id);
    this.db.prepare('UPDATE table_sessions SET host_user_id = ? WHERE id = ?').run(next.user_id, sessionId);
    this.notifications.emit('join.table', 'info', { sessionId, hostUserId: next.user_id, succession: true }, sessionId);
  }

  private openSession(partyId: string, tableId: number) {
    return this.db
      .prepare(
        `SELECT * FROM table_sessions WHERE party_id = ? AND table_id = ? AND status IN ('pending_open','open')`,
      )
      .get(partyId, tableId) as { id: number; status: string; host_user_id: string | null; party_id: string; table_id: number; join_mode: string } | undefined;
  }

  private session(id: number) {
    const row = this.db.prepare('SELECT * FROM table_sessions WHERE id = ?').get(id) as
      | { id: number; status: string; host_user_id: string | null; party_id: string; table_id: number; join_mode: string }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Table session not found');
    return row;
  }

  private order(id: number) {
    const row = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as
      | {
          id: number;
          status: string;
          user_id: string | null;
          table_session_id: number | null;
          placed_by_staff: string | null;
          tab_id: number;
        }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
    return row;
  }

  private tab(id: number) {
    const row = this.db.prepare('SELECT * FROM tabs WHERE id = ?').get(id) as
      | { id: number; kind: string; user_id: string | null; table_session_id: number | null; party_id: string }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Tab not found');
    return row;
  }

  private assertCanBill(actor: Actor, tab: { kind: string; user_id: string | null; table_session_id: number | null }): void {
    if (actor.staffId) return;
    if (tab.kind === 'person' && tab.user_id === actor.userId) return;
    if (tab.kind === 'table' && tab.table_session_id) {
      const session = this.session(tab.table_session_id);
      if (session.host_user_id === actor.userId) return;
    }
    throw new HttpError(403, 'FORBIDDEN', 'You cannot request this bill');
  }
}
