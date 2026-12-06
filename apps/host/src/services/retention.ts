import type { DB } from '../db/index.js';
import type { AuditLog } from './audit.js';
import type { SettingsService } from './settings.js';

export function runRetention(db: DB, settings: SettingsService, audit: AuditLog): { events: number; messages: number } {
  const days = settings.get('retention_days');
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const parties = db
    .prepare(`SELECT id FROM parties WHERE lifecycle = 'closed' AND closed_at IS NOT NULL AND closed_at < ?`)
    .all(cutoff) as { id: string }[];
  let messages = 0;
  for (const party of parties) {
    const info = db
      .prepare(
        `UPDATE messages SET body = '' WHERE thread_id IN (SELECT id FROM threads WHERE party_id = ?) AND body != ''`,
      )
      .run(party.id);
    messages += info.changes;
    const users = db
      .prepare(`SELECT user_id FROM party_members WHERE party_id = ?`)
      .all(party.id) as { user_id: string }[];
    for (const user of users) {
      const stillActive = db
        .prepare(
          `SELECT 1 FROM party_members pm JOIN parties p ON p.id = pm.party_id
           WHERE pm.user_id = ? AND p.lifecycle != 'closed'`,
        )
        .get(user.user_id);
      if (stillActive) continue;
      db.prepare(`UPDATE users SET nickname = 'Guest', user_agent = NULL, last_ip = NULL WHERE id = ? AND nickname != 'Host'`).run(user.user_id);
    }
  }
  audit.write(null, 'retention.run', { events: parties.length, messages });
  return { events: parties.length, messages };
}

export function eraseUser(db: DB, userId: string, audit: AuditLog, actorId: string | null): void {
  db.prepare(`UPDATE users SET nickname = 'Erased', user_agent = NULL, last_ip = NULL, ban_reason = NULL WHERE id = ?`).run(userId);
  db.prepare(
    `UPDATE messages SET body = '' WHERE sender_user_id = ? OR thread_id IN (SELECT id FROM threads WHERE user_id = ?)`,
  ).run(userId, userId);
  audit.write(actorId, 'user.erase', { userId }, { actorType: 'owner', actorId });
}
