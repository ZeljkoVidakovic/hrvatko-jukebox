import type { DB } from '../db/index.js';

export class AuditLog {
  constructor(private readonly db: DB) {}

  write(
    actor: string | null,
    action: string,
    detail?: unknown,
    meta?: { actorType?: string; actorId?: string | null },
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_log(at, actor, action, detail, actor_type, actor_id) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        Date.now(),
        actor,
        action,
        detail === undefined ? null : JSON.stringify(detail),
        meta?.actorType ?? null,
        meta?.actorId ?? null,
      );
  }

  recent(limit = 100): { id: number; at: number; actor: string | null; action: string; detail: string | null }[] {
    return this.db
      .prepare('SELECT id, at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT ?')
      .all(limit) as { id: number; at: number; actor: string | null; action: string; detail: string | null }[];
  }
}
