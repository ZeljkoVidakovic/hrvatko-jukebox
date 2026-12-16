import { randomBytes } from 'node:crypto';
import { accentAcceptable } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { AuditLog } from './audit.js';
import type { LiveHub } from './hub.js';
import type { LedgerActor, LedgerService } from './ledger.js';
import { currentParty, modulesForMode, partyById, readModules, type Modules, type PartyRow } from './party.js';
import type { QueueService } from './queue.js';
import type { SettingsService } from './settings.js';
import type { TokenService } from './tokens.js';

export interface CloseBlocker {
  code: string;
  count: number;
}

export class EventService {
  private readonly checks: ((partyId: string) => CloseBlocker[])[] = [];

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly audit: AuditLog,
    private readonly hub: LiveHub,
    private readonly queue: QueueService,
    private readonly ledger: LedgerService,
    private readonly tokens: TokenService,
  ) {}

  registerCloseCheck(check: (partyId: string) => CloseBlocker[]): void {
    this.checks.push(check);
  }

  blockers(partyId: string): CloseBlocker[] {
    return this.checks.flatMap((check) => check(partyId)).filter((item) => item.count > 0);
  }

  publicVenue() {
    return {
      name: this.settings.get('venue_name'),
      logoUrl: this.settings.get('venue_logo_file') ? `/api/venue/logo/${this.settings.get('venue_logo_file')}` : null,
      currency: this.settings.get('currency'),
      defaultLocale: this.settings.get('default_locale'),
      reportLocale: this.settings.get('report_locale'),
      accentColor: this.settings.get('accent_color'),
      languages: this.settings.get('languages_enabled'),
      timezone: this.settings.get('timezone'),
    };
  }

  publicEvent() {
    const party = currentParty(this.db);
    if (!party) return null;
    return this.present(party);
  }

  updateVenue(input: {
    venueName: string;
    currency: string;
    defaultLocale: 'en' | 'hr' | 'fr' | 'de' | 'pl';
    reportLocale: 'en' | 'hr' | 'fr' | 'de' | 'pl';
    accentColor: string;
    timezone: string;
    baseUrlOverride?: string | null;
    languagesEnabled: ('en' | 'hr' | 'fr' | 'de' | 'pl')[];
  }, actor: LedgerActor): void {
    if (!accentAcceptable(input.accentColor)) {
      throw new HttpError(400, 'VALIDATION', 'That accent colour is too hard to read');
    }
    let currencyOk: boolean;
    try {
      currencyOk = Intl.supportedValuesOf('currency').includes(input.currency.toUpperCase());
    } catch {
      currencyOk = /^[A-Z]{3}$/.test(input.currency.toUpperCase());
    }
    if (!currencyOk) throw new HttpError(400, 'VALIDATION', 'Unknown currency');
    if (input.currency.toUpperCase() !== this.settings.get('currency') && this.ledger.hasMoneyRows()) {
      throw new HttpError(409, 'CURRENCY_LOCKED', 'Currency is locked once money has been recorded');
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.timezone }).format(0);
    } catch {
      throw new HttpError(400, 'VALIDATION', 'Unknown timezone');
    }
    this.settings.set('venue_name', input.venueName.trim());
    this.settings.set('currency', input.currency.toUpperCase());
    this.settings.set('default_locale', input.defaultLocale);
    this.settings.set('report_locale', input.reportLocale);
    this.settings.set('accent_color', input.accentColor);
    this.settings.set('timezone', input.timezone);
    this.settings.set('base_url_override', input.baseUrlOverride ?? null);
    this.settings.set('languages_enabled', input.languagesEnabled);
    this.audit.write(actor.id, 'venue.update', { name: input.venueName }, { actorType: actor.type, actorId: actor.id });
    this.hub.broadcast({ type: 'venue.updated' });
  }

  history(limit: number) {
    const rows = this.db
      .prepare(`SELECT * FROM parties ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as PartyRow[];
    return rows.map((row) => this.present(row));
  }

  /**
   * Start a night. The boot-time party has no snapshot, so the first start
   * reconfigures it (new join token). A later start requires the previous
   * event to be closed.
   */
  start(input: { name: string; mode: 'jukebox' | 'bar' | 'both'; modules?: Partial<Modules>; copyFromEventId?: string }, actor: LedgerActor): PartyRow {
    const open = this.db
      .prepare(`SELECT * FROM parties WHERE lifecycle IN ('draft','active','closing') ORDER BY created_at LIMIT 1`)
      .get() as PartyRow | undefined;
    const modules = { ...modulesForMode(input.mode), ...input.modules };
    if (input.mode === 'bar' || input.mode === 'both') {
      this.settings.set('join_approval', 'on');
      this.settings.set('orders_require_accept', true);
      this.settings.set('table_open_requires_staff', true);
      if (input.mode === 'bar') this.settings.set('guest_can_create_tables', false);
    }
    if (input.copyFromEventId) this.copySettings(input.copyFromEventId);
    const now = Date.now();
    const token = randomBytes(16).toString('hex');
    let party: PartyRow;
    if (!open) {
      const id = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO parties(id, name, join_token, status, created_at, mode, lifecycle, modules, started_at, token_price_minor, settings_snapshot)
           VALUES (?, ?, ?, 'active', ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .run(id, input.name, token, now, input.mode, JSON.stringify(modules), now, this.settings.get('token_price_minor'), this.snapshot());
      party = partyById(this.db, id)!;
    } else if (open.settings_snapshot) {
      throw new HttpError(409, 'CONFLICT', 'Close the current event before starting another');
    } else {
      this.db
        .prepare(
          `UPDATE parties SET name = ?, join_token = ?, mode = ?, lifecycle = 'active', modules = ?, started_at = ?, token_price_minor = ?, settings_snapshot = ?, notes = NULL WHERE id = ?`,
        )
        .run(input.name, token, input.mode, JSON.stringify(modules), now, this.settings.get('token_price_minor'), this.snapshot(), open.id);
      party = partyById(this.db, open.id)!;
    }
    this.queue.partyId = party.id;
    this.tokens.grantCarried(party.id, actor);
    this.audit.write(actor.id, 'event.start', { id: party.id, name: input.name }, { actorType: actor.type, actorId: actor.id });
    this.publish(party);
    return party;
  }

  patch(id: string, patch: { name?: string; notes?: string; modules?: Partial<Modules> }, actor: LedgerActor): void {
    const party = partyById(this.db, id);
    if (!party) throw new HttpError(404, 'NOT_FOUND', 'Event not found');
    if (party.lifecycle === 'closed') throw new HttpError(409, 'EVENT_CLOSED', 'That event is closed');
    const modules = { ...readModules(party.modules), ...patch.modules };
    this.db
      .prepare('UPDATE parties SET name = ?, notes = ?, modules = ? WHERE id = ?')
      .run(patch.name ?? party.name, patch.notes === undefined ? party.notes : patch.notes, JSON.stringify(modules), id);
    this.publish(partyById(this.db, id)!);
    this.audit.write(actor.id, 'event.patch', { id }, { actorType: actor.type, actorId: actor.id });
  }

  beginClosing(id: string, actor: LedgerActor): void {
    const party = this.requireOpen(id);
    if (party.lifecycle !== 'active' && party.lifecycle !== 'draft') {
      throw new HttpError(409, 'CONFLICT', 'This event is not active');
    }
    this.db.prepare(`UPDATE parties SET lifecycle = 'closing' WHERE id = ?`).run(id);
    this.audit.write(actor.id, 'event.begin_closing', { id }, { actorType: actor.type, actorId: actor.id });
    this.publish(partyById(this.db, id)!);
  }

  close(id: string, actor: LedgerActor, force: boolean, reason?: string): { blockers: CloseBlocker[] } {
    const party = this.requireOpen(id);
    const blockers = this.blockers(id);
    if (blockers.length > 0 && !force) {
      throw new HttpError(409, 'CONFLICT', 'Close checks failed', { blockers });
    }
    if (force && blockers.length > 0) {
      this.audit.write(actor.id, 'event.force_close', { id, reason, blockers }, { actorType: actor.type, actorId: actor.id });
      const tabs = this.db
        .prepare(`SELECT id FROM tabs WHERE party_id = ? AND status IN ('open','bill_requested','paid')`)
        .all(id) as { id: number }[];
      for (const tab of tabs) {
        if (this.ledger.balance(tab.id) > 0) this.ledger.writeOff(tab.id, actor, reason || 'force close');
      }
    }
    const paid = this.db
      .prepare(`SELECT id, user_id FROM queue_items WHERE party_id = ? AND status = 'queued' AND paid_token = 1`)
      .all(id) as { id: number; user_id: string | null }[];
    for (const row of paid) {
      if (!row.user_id) continue;
      this.ledger.tokenDelta({
        partyId: id,
        userId: row.user_id,
        delta: 1,
        reason: 'refund',
        refType: 'queue_item',
        refId: String(row.id),
        note: 'event closed',
        actor,
      });
    }
    this.tokens.applyUnspent(id, actor);
    const now = Date.now();
    this.db
      .prepare(`UPDATE queue_items SET status = 'removed', ended_at = ? WHERE party_id = ? AND status = 'queued'`)
      .run(now, id);
    this.db
      .prepare(`UPDATE parties SET lifecycle = 'closed', status = 'ended', ended_at = ?, closed_at = ? WHERE id = ?`)
      .run(now, now, id);
    this.audit.write(actor.id, 'event.close', { id, force, reason }, { actorType: actor.type, actorId: actor.id });
    this.hub.broadcast({
      type: 'event.updated',
      id,
      name: party.name,
      mode: party.mode,
      modules: { ...readModules(party.modules) },
      lifecycle: 'closed',
    });
    return { blockers };
  }

  reopen(id: string, actor: LedgerActor): void {
    if (actor.type !== 'owner') throw new HttpError(403, 'FORBIDDEN', 'Only the owner can reopen an event');
    const party = partyById(this.db, id);
    if (!party || party.lifecycle !== 'closed' || !party.closed_at) {
      throw new HttpError(409, 'CONFLICT', 'That event is not closed');
    }
    if (Date.now() - party.closed_at > 24 * 60 * 60 * 1000) {
      throw new HttpError(409, 'CONFLICT', 'Reopen is only available for 24 hours');
    }
    const other = currentParty(this.db);
    if (other && other.id !== id) throw new HttpError(409, 'CONFLICT', 'Another event is already open');
    this.db.prepare(`UPDATE parties SET lifecycle = 'active', status = 'active', closed_at = NULL, ended_at = NULL WHERE id = ?`).run(id);
    this.queue.partyId = id;
    this.audit.write(actor.id, 'event.reopen', { id }, { actorType: 'owner', actorId: actor.id });
    this.publish(partyById(this.db, id)!);
  }

  private requireOpen(id: string): PartyRow {
    const party = partyById(this.db, id);
    if (!party) throw new HttpError(404, 'NOT_FOUND', 'Event not found');
    if (party.lifecycle === 'closed') throw new HttpError(409, 'EVENT_CLOSED', 'That event is closed');
    return party;
  }

  applyQueueLimit(): { applied: boolean } {
    const party = currentParty(this.db);
    if (!party?.settings_snapshot) return { applied: false };
    const snap = JSON.parse(party.settings_snapshot) as Record<string, unknown>;
    snap.per_user_limit = this.settings.get('per_user_limit');
    this.db.prepare('UPDATE parties SET settings_snapshot = ? WHERE id = ?').run(JSON.stringify(snap), party.id);
    this.queue.publish();
    return { applied: true };
  }

  private snapshot(): string {
    const keys = [
      'per_user_limit',
      'token_price_minor',
      'join_approval',
      'currency',
      'paid_priority',
      'max_paid_pending_per_user',
      'unspent_tokens_at_end',
      'orders_require_accept',
      'table_open_requires_staff',
      'guest_can_create_tables',
      'allow_ordering_without_table',
    ] as const;
    const snap: Record<string, unknown> = {};
    for (const key of keys) snap[key] = this.settings.get(key);
    return JSON.stringify(snap);
  }

  private copySettings(eventId: string): void {
    const previous = partyById(this.db, eventId);
    if (!previous?.settings_snapshot) return;
    const snap = JSON.parse(previous.settings_snapshot) as Record<string, unknown>;
    if (typeof snap.join_approval === 'string') this.settings.set('join_approval', snap.join_approval as 'off' | 'on');
    if (typeof snap.per_user_limit === 'number' || snap.per_user_limit === null) {
      this.settings.set('per_user_limit', snap.per_user_limit as number | null);
    }
  }

  private present(party: PartyRow) {
    return {
      id: party.id,
      name: party.name,
      mode: party.mode,
      lifecycle: party.lifecycle,
      modules: { ...readModules(party.modules) },
      startedAt: party.started_at,
      closedAt: party.closed_at,
      joinToken: party.join_token,
      notes: party.notes,
    };
  }

  private publish(party: PartyRow): void {
    this.hub.broadcast({
      type: 'event.updated',
      id: party.id,
      name: party.name,
      mode: party.mode,
      modules: { ...readModules(party.modules) },
      lifecycle: party.lifecycle,
    });
  }
}
