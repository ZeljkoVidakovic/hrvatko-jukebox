import { randomInt } from 'node:crypto';
import type { I18nMap } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import type { LiveHub } from './hub.js';
import type { LedgerActor, LedgerService } from './ledger.js';
import { currentParty, readModules, type PartyRow } from './party.js';
import type { SettingsService } from './settings.js';

export class TokenService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditLog,
    private readonly hub: LiveHub,
  ) {}

  private party(): PartyRow {
    const party = currentParty(this.db);
    if (!party) throw new HttpError(409, 'EVENT_CLOSED', 'No event is open');
    return party;
  }

  enabled(party = this.party()): boolean {
    return readModules(party.modules).tokens;
  }

  priceMinor(party = this.party()): number {
    return party.token_price_minor ?? this.settings.get('token_price_minor');
  }

  balance(userId: string, partyId?: string): number {
    const id = partyId ?? this.party().id;
    return this.ledger.tokenBalance(id, userId);
  }

  paidPending(userId: string): number {
    const party = this.party();
    const row = this.db
      .prepare(
        `SELECT count(*) AS n FROM queue_items WHERE party_id = ? AND user_id = ? AND status = 'queued' AND paid_token = 1`,
      )
      .get(party.id, userId) as { n: number };
    return row.n;
  }

  packs(): { id: number; name: I18nMap; tokens: number; priceMinor: number; active: boolean; sort: number }[] {
    const rows = this.db
      .prepare('SELECT * FROM token_packs WHERE active = 1 ORDER BY sort, id')
      .all() as { id: number; name_i18n: string; tokens: number; price_minor: number; active: number; sort: number }[];
    return rows.map((row) => ({
      id: row.id,
      name: JSON.parse(row.name_i18n) as I18nMap,
      tokens: row.tokens,
      priceMinor: row.price_minor,
      active: row.active === 1,
      sort: row.sort,
    }));
  }

  guestConfig() {
    const party = this.party();
    return {
      enabled: this.enabled(party),
      priceMinor: this.priceMinor(party),
      packs: this.packs(),
      currency: this.settings.get('currency'),
      maxPaidPending: this.settings.event('max_paid_pending_per_user'),
    };
  }

  request(userId: string, input: { packId?: number; qty?: number }): { id: number; code: string; totalMinor: number; tokens: number } {
    const party = this.party();
    if (!this.enabled(party)) throw new HttpError(403, 'FORBIDDEN', 'Song tokens are off for this event');
    if (party.lifecycle !== 'active') throw new HttpError(403, 'EVENT_CLOSING', 'This event is not selling tokens');
    const open = this.db
      .prepare(
        `SELECT count(*) AS n FROM token_purchases WHERE party_id = ? AND user_id = ? AND status = 'requested'`,
      )
      .get(party.id, userId) as { n: number };
    if (open.n >= 3) throw new HttpError(409, 'LIMIT_REACHED', 'You already have open token requests');
    let tokens = input.qty ?? 1;
    let total = this.priceMinor(party) * tokens;
    let packId: number | null = null;
    let unit = this.priceMinor(party);
    if (input.packId) {
      const pack = this.db.prepare('SELECT * FROM token_packs WHERE id = ? AND active = 1').get(input.packId) as
        | { id: number; tokens: number; price_minor: number }
        | undefined;
      if (!pack) throw new HttpError(404, 'NOT_FOUND', 'Token pack not found');
      packId = pack.id;
      tokens = pack.tokens;
      total = pack.price_minor;
      unit = Math.round(pack.price_minor / pack.tokens);
    }
    if (total <= 0 && this.priceMinor(party) <= 0) {
      throw new HttpError(409, 'CONFLICT', 'Token price is not set');
    }
    const code = this.freshCode();
    const info = this.db
      .prepare(
        `INSERT INTO token_purchases(party_id, user_id, pack_id, tokens, unit_price_minor, total_minor, code, status, requested_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?)`,
      )
      .run(party.id, userId, packId, tokens, unit, total, code, Date.now());
    const id = Number(info.lastInsertRowid);
    this.hub.send(userId, { type: 'token.purchase.updated', id, status: 'requested' });
    this.hub.broadcast({ type: 'approvals.updated', tokenPending: this.pendingCount() }, 'staff');
    return { id, code, totalMinor: total, tokens };
  }

  cancel(userId: string, id: number): void {
    const row = this.purchase(id);
    if (row.user_id !== userId) throw new HttpError(403, 'FORBIDDEN', 'Not your request');
    if (row.status !== 'requested') throw new HttpError(409, 'CONFLICT', 'That request is already decided');
    this.db.prepare(`UPDATE token_purchases SET status = 'cancelled', decided_at = ? WHERE id = ?`).run(Date.now(), id);
    this.hub.send(userId, { type: 'token.purchase.updated', id, status: 'cancelled' });
  }

  approve(id: number, settlement: 'cash' | 'tab' | 'iou', actor: LedgerActor, tableSessionId?: number | null): void {
    const row = this.purchase(id);
    if (row.status !== 'requested') throw new HttpError(409, 'CONFLICT', 'That request is already decided');
    const run = this.db.transaction(() => {
      const fresh = this.purchase(id);
      if (fresh.status !== 'requested') throw new HttpError(409, 'CONFLICT', 'That request is already decided');
      const tabId =
        settlement === 'tab' && tableSessionId
          ? this.ledger.tableTab(fresh.party_id, tableSessionId)
          : this.ledger.personTab(fresh.party_id, fresh.user_id);
      this.ledger.charge({
        tabId,
        kind: 'tokens',
        userId: fresh.user_id,
        refType: 'token_purchase',
        refId: String(id),
        description: `Song tokens ×${fresh.tokens}`,
        qty: fresh.tokens,
        amountMinor: fresh.total_minor,
        actor,
      });
      if (settlement === 'cash') {
        this.ledger.payment({
          tabId,
          amountMinor: fresh.total_minor,
          method: 'cash',
          forUserId: fresh.user_id,
          actor,
        });
      }
      this.ledger.tokenDelta({
        partyId: fresh.party_id,
        userId: fresh.user_id,
        delta: fresh.tokens,
        reason: 'purchase',
        refType: 'token_purchase',
        refId: String(id),
        actor,
      });
      this.db
        .prepare(
          `UPDATE token_purchases SET status = 'approved', settlement = ?, tab_id = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
        )
        .run(settlement, tabId, actor.id, Date.now(), id);
    });
    run();
    this.hub.send(row.user_id, { type: 'token.purchase.updated', id, status: 'approved' });
    this.hub.send(row.user_id, {
      type: 'tokens.updated',
      balance: this.ledger.tokenBalance(row.party_id, row.user_id),
      freeSlots: { limit: null, used: 0 },
    });
    this.hub.broadcast({ type: 'approvals.updated', tokenPending: this.pendingCount() }, 'staff');
  }

  reject(id: number, actor: LedgerActor, reason: string): void {
    const row = this.purchase(id);
    if (row.status !== 'requested') throw new HttpError(409, 'CONFLICT', 'That request is already decided');
    this.db
      .prepare(
        `UPDATE token_purchases SET status = 'rejected', reject_reason = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
      )
      .run(reason, actor.id, Date.now(), id);
    this.audit.write(actor.id, 'token.reject', { id, reason }, { actorType: actor.type, actorId: actor.id });
    this.hub.send(row.user_id, { type: 'token.purchase.updated', id, status: 'rejected' });
  }

  adjust(userId: string, delta: number, reason: 'grant' | 'adjust', note: string, actor: LedgerActor): void {
    const party = this.party();
    if (reason === 'grant' && delta <= 0) throw new HttpError(400, 'VALIDATION', 'A gift must add tokens');
    const next = this.balance(userId, party.id) + delta;
    if (next < 0) throw new HttpError(409, 'CONFLICT', 'Token balance cannot go below zero');
    this.ledger.tokenDelta({
      partyId: party.id,
      userId,
      delta,
      reason,
      note,
      actor,
    });
  }

  expireDue(): number {
    const party = currentParty(this.db);
    if (!party) return 0;
    const ttl = this.settings.get('token_request_ttl_min') * 60_000;
    const rows = this.db
      .prepare(
        `SELECT id, user_id FROM token_purchases WHERE party_id = ? AND status = 'requested' AND requested_at < ?`,
      )
      .all(party.id, Date.now() - ttl) as { id: number; user_id: string }[];
    for (const row of rows) {
      this.db.prepare(`UPDATE token_purchases SET status = 'expired', decided_at = ? WHERE id = ?`).run(Date.now(), row.id);
      this.hub.send(row.user_id, { type: 'token.purchase.updated', id: row.id, status: 'expired' });
    }
    return rows.length;
  }

  applyUnspent(partyId: string, actor: LedgerActor): { userId: string; balance: number; action: string }[] {
    const policy = this.settings.event('unspent_tokens_at_end');
    const rows = this.db
      .prepare(
        `SELECT user_id, coalesce(sum(delta), 0) AS balance FROM token_ledger WHERE party_id = ? GROUP BY user_id HAVING balance > 0`,
      )
      .all(partyId) as { user_id: string; balance: number }[];
    const out: { userId: string; balance: number; action: string }[] = [];
    for (const row of rows) {
      if (policy === 'carry_over') {
        out.push({ userId: row.user_id, balance: row.balance, action: 'carry_over' });
        continue;
      }
      if (policy === 'refund_to_tab') {
        const tabId = this.ledger.personTab(partyId, row.user_id);
        const price = currentParty(this.db)?.token_price_minor ?? this.settings.get('token_price_minor');
        this.ledger.charge({
          tabId,
          kind: 'discount',
          userId: row.user_id,
          description: 'Unspent song tokens',
          amountMinor: -row.balance * price,
          actor,
        });
      }
      this.ledger.tokenDelta({
        partyId,
        userId: row.user_id,
        delta: -row.balance,
        reason: 'expire',
        note: policy,
        actor,
      });
      out.push({ userId: row.user_id, balance: row.balance, action: policy });
    }
    if (policy === 'carry_over') {
      this.settings.setRaw('token_carry', out);
    }
    return out;
  }

  grantCarried(partyId: string, actor: LedgerActor): void {
    const raw = this.settings.raw('token_carry') as unknown;
    if (!raw) return;
    const rows = Array.isArray(raw) ? (raw as { userId: string; balance: number }[]) : [];
    for (const row of rows) {
      if (row.balance > 0) {
        this.ledger.tokenDelta({
          partyId,
          userId: row.userId,
          delta: row.balance,
          reason: 'grant',
          note: 'carry_over',
          actor,
        });
      }
    }
    this.settings.setRaw('token_carry', null);
  }

  saveConfig(input: {
    priceMinor: number;
    paidPriority: 'none' | 'bump';
    maxPaidPending: number;
    unspentTokensAtEnd: 'expire' | 'refund_to_tab' | 'carry_over';
    requestTtlMin: number;
    packs: { id?: number; name: I18nMap; tokens: number; priceMinor: number; active: boolean; sort: number }[];
  }): void {
    const before = this.settings.get('token_price_minor');
    this.settings.set('token_price_minor', input.priceMinor);
    this.settings.set('paid_priority', input.paidPriority);
    this.settings.set('max_paid_pending_per_user', input.maxPaidPending);
    this.settings.set('unspent_tokens_at_end', input.unspentTokensAtEnd);
    this.settings.set('token_request_ttl_min', input.requestTtlMin);
    const party = currentParty(this.db);
    if (party && party.token_price_minor == null) {
      this.db.prepare('UPDATE parties SET token_price_minor = ? WHERE id = ?').run(input.priceMinor, party.id);
    }
    const run = this.db.transaction(() => {
      this.db.prepare('UPDATE token_packs SET active = 0').run();
      for (const pack of input.packs) {
        if (pack.id) {
          this.db
            .prepare(
              `UPDATE token_packs SET name_i18n = ?, tokens = ?, price_minor = ?, active = ?, sort = ? WHERE id = ?`,
            )
            .run(JSON.stringify(pack.name), pack.tokens, pack.priceMinor, pack.active ? 1 : 0, pack.sort, pack.id);
        } else {
          this.db
            .prepare(
              `INSERT INTO token_packs(name_i18n, tokens, price_minor, active, sort) VALUES (?, ?, ?, ?, ?)`,
            )
            .run(JSON.stringify(pack.name), pack.tokens, pack.priceMinor, pack.active ? 1 : 0, pack.sort);
        }
      }
    });
    run();
    this.audit.write(null, 'token.price', { before, after: input.priceMinor });
  }

  listPurchases(status?: string) {
    const normalised = status === 'pending' ? 'requested' : status;
    const party = currentParty(this.db);
    if (!party) return [];
    const rows = this.db
      .prepare(
        `SELECT p.*, u.nickname FROM token_purchases p JOIN users u ON u.id = p.user_id
         WHERE p.party_id = ? AND (? IS NULL OR p.status = ?) ORDER BY p.requested_at DESC`,
      )
      .all(party.id, normalised ?? null, normalised ?? null) as Record<string, unknown>[];
    return rows;
  }

  pendingCount(): number {
    const party = currentParty(this.db);
    if (!party) return 0;
    const row = this.db
      .prepare(`SELECT count(*) AS n FROM token_purchases WHERE party_id = ? AND status = 'requested'`)
      .get(party.id) as { n: number };
    return row.n;
  }

  private purchase(id: number) {
    const row = this.db.prepare('SELECT * FROM token_purchases WHERE id = ?').get(id) as
      | {
          id: number;
          party_id: string;
          user_id: string;
          tokens: number;
          total_minor: number;
          status: string;
        }
      | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Token request not found');
    return row;
  }

  private freshCode(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = `T-${randomInt(1000, 10000)}`;
      const taken = this.db.prepare(`SELECT 1 FROM token_purchases WHERE code = ? AND status = 'requested'`).get(code);
      if (!taken) return code;
    }
    return `T-${randomInt(100000, 999999)}`;
  }
}
