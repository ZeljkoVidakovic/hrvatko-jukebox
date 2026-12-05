import type { DB } from '../db/index.js';

export class AuditLog {
  constructor(private readonly db: DB) {}

  write(actor: string | null, action: string, detail?: unknown): void {
    this.db
      .prepare('INSERT INTO audit_log(at, actor, action, detail) VALUES (?, ?, ?, ?)')
      .run(Date.now(), actor, action, detail === undefined ? null : JSON.stringify(detail));
  }

  recent(limit = 100): { id: number; at: number; actor: string | null; action: string; detail: string | null }[] {
    return this.db
      .prepare('SELECT id, at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT ?')
      .all(limit) as { id: number; at: number; actor: string | null; action: string; detail: string | null }[];
  }
}
