import { createHash } from 'node:crypto';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import { currentParty } from './party.js';
import type { SettingsService } from './settings.js';

export interface LedgerActor {
  type: string;
  id: string | null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class LedgerService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
  ) {}

  hasMoneyRows(): boolean {
    const charges = this.db.prepare('SELECT count(*) AS n FROM charges').get() as { n: number };
    const payments = this.db.prepare('SELECT count(*) AS n FROM payments').get() as { n: number };
    return charges.n + payments.n > 0;
  }

  balance(tabId: number): number {
    const charges = this.db
      .prepare('SELECT coalesce(sum(amount_minor), 0) AS n FROM charges WHERE tab_id = ? AND voided_at IS NULL')
      .get(tabId) as { n: number };
    const payments = this.db
      .prepare('SELECT coalesce(sum(amount_minor), 0) AS n FROM payments WHERE tab_id = ? AND voided_at IS NULL')
      .get(tabId) as { n: number };
    return charges.n - payments.n;
  }

  tokenBalance(partyId: string, userId: string): number {
    const row = this.db
      .prepare('SELECT coalesce(sum(delta), 0) AS n FROM token_ledger WHERE party_id = ? AND user_id = ?')
      .get(partyId, userId) as { n: number };
    return row.n;
  }

  personTab(partyId: string, userId: string): number {
    const existing = this.db
      .prepare(`SELECT id FROM tabs WHERE party_id = ? AND user_id = ? AND kind = 'person'`)
      .get(partyId, userId) as { id: number } | undefined;
    if (existing) return existing.id;
    const info = this.db
      .prepare(
        `INSERT INTO tabs(party_id, kind, user_id, status, created_at) VALUES (?, 'person', ?, 'open', ?)`,
      )
      .run(partyId, userId, Date.now());
    return Number(info.lastInsertRowid);
  }

  tableTab(partyId: string, tableSessionId: number): number {
    const existing = this.db
      .prepare(`SELECT id FROM tabs WHERE party_id = ? AND table_session_id = ? AND kind = 'table'`)
      .get(partyId, tableSessionId) as { id: number } | undefined;
    if (existing) return existing.id;
    const info = this.db
      .prepare(
        `INSERT INTO tabs(party_id, kind, table_session_id, status, created_at) VALUES (?, 'table', ?, 'open', ?)`,
      )
      .run(partyId, tableSessionId, Date.now());
    return Number(info.lastInsertRowid);
  }

  /** Insert a charge. Caller may already be inside a transaction. */
  charge(input: {
    tabId: number;
    kind: 'order' | 'tokens' | 'manual' | 'discount' | 'tip';
    userId?: string | null;
    refType?: string | null;
    refId?: string | null;
    description: string;
    qty?: number;
    amountMinor: number;
    actor: LedgerActor;
  }): number {
    this.assertTabOpen(input.tabId);
    if (input.kind === 'discount' && input.amountMinor >= 0) {
      throw new HttpError(400, 'VALIDATION', 'A discount must be a negative amount');
    }
    if (input.kind !== 'discount' && input.amountMinor < 0) {
      throw new HttpError(400, 'VALIDATION', 'Amount must be zero or more');
    }
    const at = Date.now();
    const payload = {
      tab_id: input.tabId,
      kind: input.kind,
      amount_minor: input.amountMinor,
      description: input.description,
      created_at: at,
    };
    const info = this.db
      .prepare(
        `INSERT INTO charges(tab_id, kind, user_id, ref_type, ref_id, description, qty, amount_minor, created_by_type, created_by, created_at, prev_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.tabId,
        input.kind,
        input.userId ?? null,
        input.refType ?? null,
        input.refId ?? null,
        input.description,
        input.qty ?? 1,
        input.amountMinor,
        input.actor.type,
        input.actor.id,
        at,
        this.chain('charges', payload),
      );
    this.audit.write(input.actor.id, 'charge.create', payload, { actorType: input.actor.type, actorId: input.actor.id });
    this.refreshPaid(input.tabId);
    return Number(info.lastInsertRowid);
  }

  payment(input: {
    tabId: number;
    amountMinor: number;
    method: 'cash' | 'card' | 'other';
    forUserId?: string | null;
    externalReceiptNo?: string | null;
    note?: string | null;
    actor: LedgerActor;
  }): number {
    this.assertTabOpen(input.tabId);
    if (input.amountMinor <= 0) throw new HttpError(400, 'VALIDATION', 'Payment must be more than zero');
    const at = Date.now();
    const payload = {
      tab_id: input.tabId,
      amount_minor: input.amountMinor,
      method: input.method,
      created_at: at,
    };
    const info = this.db
      .prepare(
        `INSERT INTO payments(tab_id, amount_minor, method, for_user_id, external_receipt_no, received_by, created_at, note, prev_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.tabId,
        input.amountMinor,
        input.method,
        input.forUserId ?? null,
        input.externalReceiptNo ?? null,
        input.actor.id ?? 'staff',
        at,
        input.note ?? null,
        this.chain('payments', payload),
      );
    this.audit.write(input.actor.id, 'payment.create', payload, { actorType: input.actor.type, actorId: input.actor.id });
    this.refreshPaid(input.tabId);
    return Number(info.lastInsertRowid);
  }

  voidCharge(chargeId: number, actor: LedgerActor, reason: string, ownOnlyUser?: string | null): void {
    const row = this.db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId) as
      | { id: number; tab_id: number; voided_at: number | null; created_by: string | null; ref_type: string | null }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Charge not found');
    if (row.voided_at) throw new HttpError(409, 'CONFLICT', 'Charge is already void');
    if (ownOnlyUser && row.created_by !== ownOnlyUser) {
      throw new HttpError(403, 'FORBIDDEN', 'You can only void your own entries');
    }
    this.db
      .prepare('UPDATE charges SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?')
      .run(Date.now(), actor.id, reason, chargeId);
    this.audit.write(actor.id, 'charge.void', { chargeId, reason }, { actorType: actor.type, actorId: actor.id });
    this.refreshPaid(row.tab_id);
  }

  voidPayment(paymentId: number, actor: LedgerActor, reason: string): void {
    const row = this.db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
      | { id: number; tab_id: number; voided_at: number | null }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Payment not found');
    if (row.voided_at) throw new HttpError(409, 'CONFLICT', 'Payment is already void');
    this.db
      .prepare('UPDATE payments SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?')
      .run(Date.now(), actor.id, reason, paymentId);
    this.audit.write(actor.id, 'payment.void', { paymentId, reason }, { actorType: actor.type, actorId: actor.id });
    this.refreshPaid(row.tab_id);
  }

  writeOff(tabId: number, actor: LedgerActor, reason: string): void {
    const balance = this.balance(tabId);
    this.db
      .prepare(`UPDATE tabs SET status = 'written_off', closed_at = ?, closed_by = ? WHERE id = ?`)
      .run(Date.now(), actor.id, tabId);
    this.audit.write(actor.id, 'tab.write_off', { tabId, balance, reason }, { actorType: actor.type, actorId: actor.id });
  }

  requestBill(tabId: number, by: string): void {
    this.db
      .prepare(
        `UPDATE tabs SET status = 'bill_requested', bill_requested_at = ?, bill_requested_by = ? WHERE id = ? AND status = 'open'`,
      )
      .run(Date.now(), by, tabId);
  }

  cancelBill(tabId: number): void {
    const payments = this.db
      .prepare('SELECT count(*) AS n FROM payments WHERE tab_id = ? AND voided_at IS NULL')
      .get(tabId) as { n: number };
    if (payments.n > 0) throw new HttpError(409, 'CONFLICT', 'A payment is already recorded');
    this.db.prepare(`UPDATE tabs SET status = 'open', bill_requested_at = NULL WHERE id = ? AND status = 'bill_requested'`).run(tabId);
  }

  reopenBill(tabId: number): void {
    this.db
      .prepare(`UPDATE tabs SET status = 'open' WHERE id = ? AND status = 'bill_requested'`)
      .run(tabId);
  }

  closeTab(tabId: number, actorId: string | null): void {
    if (this.balance(tabId) > 0) throw new HttpError(409, 'CONFLICT', 'Tab still has a balance');
    this.db
      .prepare(`UPDATE tabs SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?`)
      .run(Date.now(), actorId, tabId);
  }

  /** Token ledger insert. Does not open a transaction. */
  tokenDelta(input: {
    partyId: string;
    userId: string;
    delta: number;
    reason: 'purchase' | 'grant' | 'spend' | 'refund' | 'adjust' | 'expire';
    refType?: string | null;
    refId?: string | null;
    note?: string | null;
    actor: LedgerActor;
  }): number {
    if (input.reason === 'spend' || input.reason === 'adjust' || input.reason === 'expire') {
      if (input.delta > 0 && input.reason !== 'adjust') {
        throw new HttpError(400, 'VALIDATION', 'That token reason must not increase the balance');
      }
    }
    const at = Date.now();
    const payload = {
      party_id: input.partyId,
      user_id: input.userId,
      delta: input.delta,
      reason: input.reason,
      created_at: at,
    };
    const info = this.db
      .prepare(
        `INSERT INTO token_ledger(party_id, user_id, delta, reason, ref_type, ref_id, note, actor_type, actor_id, created_at, prev_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.partyId,
        input.userId,
        input.delta,
        input.reason,
        input.refType ?? null,
        input.refId ?? null,
        input.note ?? null,
        input.actor.type,
        input.actor.id,
        at,
        this.chain('token_ledger', payload),
      );
    if (input.reason !== 'spend') {
      this.audit.write(input.actor.id, `token.${input.reason}`, payload, {
        actorType: input.actor.type,
        actorId: input.actor.id,
      });
    }
    return Number(info.lastInsertRowid);
  }

  verifyChain(): { ok: boolean; brokenAt: string | null } {
    const specs = [
      {
        table: 'charges',
        columns: 'id, prev_hash, tab_id, kind, amount_minor, description, created_at',
        canonical(row: Record<string, unknown>) {
          return {
            tab_id: row.tab_id,
            kind: row.kind,
            amount_minor: row.amount_minor,
            description: row.description,
            created_at: row.created_at,
          };
        },
      },
      {
        table: 'payments',
        columns: 'id, prev_hash, tab_id, amount_minor, method, created_at',
        canonical(row: Record<string, unknown>) {
          return {
            tab_id: row.tab_id,
            amount_minor: row.amount_minor,
            method: row.method,
            created_at: row.created_at,
          };
        },
      },
      {
        table: 'token_ledger',
        columns: 'id, prev_hash, party_id, user_id, delta, reason, created_at',
        canonical(row: Record<string, unknown>) {
          return {
            party_id: row.party_id,
            user_id: row.user_id,
            delta: row.delta,
            reason: row.reason,
            created_at: row.created_at,
          };
        },
      },
    ];
    for (const spec of specs) {
      const rows = this.db.prepare(`SELECT ${spec.columns} FROM ${spec.table} ORDER BY id`).all() as Record<
        string,
        unknown
      >[];
      let previous = '';
      for (const row of rows) {
        if (!this.settings.get('ledger_hash_chain')) continue;
        const expect = sha256(`${previous}${JSON.stringify(spec.canonical(row))}`);
        if (row.prev_hash !== expect) return { ok: false, brokenAt: `${spec.table}:${String(row.id)}` };
        previous = expect;
      }
    }
    return { ok: true, brokenAt: null };
  }

  private chain(table: string, payload: unknown): string | null {
    if (!this.settings.get('ledger_hash_chain')) return null;
    const prev = this.db.prepare(`SELECT prev_hash FROM ${table} ORDER BY id DESC LIMIT 1`).get() as
      | { prev_hash: string | null }
      | undefined;
    return sha256(`${prev?.prev_hash ?? ''}${JSON.stringify(payload)}`);
  }

  private assertTabOpen(tabId: number): void {
    const tab = this.db.prepare('SELECT status, party_id FROM tabs WHERE id = ?').get(tabId) as
      | { status: string; party_id: string }
      | undefined;
    if (!tab) throw new HttpError(404, 'NOT_FOUND', 'Tab not found');
    if (tab.status === 'closed' || tab.status === 'written_off') {
      throw new HttpError(409, 'EVENT_CLOSED', 'This tab is closed');
    }
    const party = currentParty(this.db);
    if (party && party.id === tab.party_id && party.lifecycle === 'closed') {
      throw new HttpError(409, 'EVENT_CLOSED', 'This event is closed');
    }
  }

  private refreshPaid(tabId: number): void {
    const tab = this.db.prepare('SELECT status FROM tabs WHERE id = ?').get(tabId) as { status: string } | undefined;
    if (!tab || tab.status === 'closed' || tab.status === 'written_off') return;
    const payments = this.db
      .prepare('SELECT count(*) AS n FROM payments WHERE tab_id = ? AND voided_at IS NULL')
      .get(tabId) as { n: number };
    const balance = this.balance(tabId);
    if (balance <= 0 && payments.n > 0) {
      this.db.prepare(`UPDATE tabs SET status = 'paid' WHERE id = ?`).run(tabId);
      return;
    }
    if (tab.status === 'paid' && balance > 0) {
      this.db.prepare(`UPDATE tabs SET status = 'open' WHERE id = ?`).run(tabId);
    }
  }
}
