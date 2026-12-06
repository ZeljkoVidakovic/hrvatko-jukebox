import type { DB } from '../db/index.js';
import type { LiveHub } from './hub.js';
import { currentParty } from './party.js';
import type { SettingsService } from './settings.js';
import type { NativeNotifier } from './native-notify.js';

export class NotificationService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
    private readonly native: NativeNotifier,
  ) {}

  emit(
    type: string,
    severity: 'info' | 'attention' | 'urgent',
    payload: Record<string, unknown>,
    tableSessionId?: number | null,
    userId?: string | null,
  ): number {
    const party = currentParty(this.db);
    if (!party) return 0;
    const info = this.db
      .prepare(
        `INSERT INTO notifications(party_id, type, severity, table_session_id, user_id, ref_type, ref_id, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        party.id,
        type,
        severity,
        tableSessionId ?? null,
        userId ?? null,
        null,
        payload.orderId ? String(payload.orderId) : null,
        JSON.stringify(payload),
        Date.now(),
      );
    const id = Number(info.lastInsertRowid);
    this.hub.broadcast(
      { type: 'notification.created', id, notificationType: type, severity, tableSessionId: tableSessionId ?? null },
      'staff',
    );
    if ((severity === 'urgent' || severity === 'attention') && !this.hub.staffConnected()) {
      this.native.notify('Hrvatko Jukebox', type, undefined);
    }
    return id;
  }

  list(openOnly: boolean) {
    const party = currentParty(this.db);
    if (!party) return [];
    return this.db
      .prepare(
        `SELECT * FROM notifications WHERE party_id = ? AND (? = 0 OR resolved_at IS NULL) ORDER BY id DESC LIMIT 200`,
      )
      .all(party.id, openOnly ? 1 : 0) as Record<string, unknown>[];
  }

  resolve(id: number, staffId: string | null): void {
    this.db
      .prepare('UPDATE notifications SET resolved_at = ?, resolved_by = ?, ack_count = ack_count + 1 WHERE id = ? AND resolved_at IS NULL')
      .run(Date.now(), staffId, id);
    this.hub.broadcast({ type: 'notification.resolved', id }, 'staff');
  }

  resolveAll(tableSessionId: number | undefined, staffId: string | null): void {
    const party = currentParty(this.db);
    if (!party) return;
    const rows = this.db
      .prepare(
        `SELECT id FROM notifications WHERE party_id = ? AND resolved_at IS NULL AND (? IS NULL OR table_session_id = ?)`,
      )
      .all(party.id, tableSessionId ?? null, tableSessionId ?? null) as { id: number }[];
    for (const row of rows) this.resolve(row.id, staffId);
  }

  escalate(): number {
    const party = currentParty(this.db);
    if (!party) return 0;
    const now = Date.now();
    const rules: { type: string; minutes: number; next: string }[] = [
      { type: 'order.new', minutes: this.settings.get('escalate_order_after_min'), next: 'order.unattended' },
      { type: 'join.table', minutes: this.settings.get('escalate_join_after_min'), next: 'join.table.unattended' },
      { type: 'join.event', minutes: this.settings.get('escalate_join_after_min'), next: 'join.event.unattended' },
      { type: 'bill.requested', minutes: this.settings.get('escalate_bill_after_min'), next: 'bill.unattended' },
    ];
    let count = 0;
    for (const rule of rules) {
      const rows = this.db
        .prepare(
          `SELECT id, table_session_id FROM notifications
           WHERE party_id = ? AND type = ? AND resolved_at IS NULL AND escalated = 0 AND created_at < ?`,
        )
        .all(party.id, rule.type, now - rule.minutes * 60_000) as { id: number; table_session_id: number | null }[];
      for (const row of rows) {
        this.db.prepare('UPDATE notifications SET escalated = 1, severity = ? WHERE id = ?').run('urgent', row.id);
        this.emit(rule.next, 'urgent', { sourceId: row.id }, row.table_session_id);
        this.hub.broadcast({ type: 'notification.escalated', id: row.id, notificationType: rule.next }, 'staff');
        count += 1;
      }
    }
    return count;
  }
}
