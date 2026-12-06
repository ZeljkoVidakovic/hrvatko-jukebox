import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { SettingsService } from './settings.js';

export interface AllowEntry {
  rootId: number;
  relDir: string;
}

export interface TrackScope {
  sql: string;
  params: (string | number)[];
}

/** `_` and `%` are literal folder characters. LIKE treats them as wildcards unless escaped. */
const LIKE_CHILD = `t.rel_dir LIKE replace(replace(replace(a.rel_dir, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '/%' ESCAPE '\\'`;

/** Path-boundary allowlist. `Rock` does not match `Rock2`. An empty relDir is the whole root. */
export function trackAllowed(
  track: { root_id: number; rel_dir: string; uploaded_by: string | null },
  entries: AllowEntry[],
  userId: string | null,
): boolean {
  if (userId && track.uploaded_by === userId) return true;
  return entries.some((entry) => {
    if (entry.rootId !== track.root_id) return false;
    if (entry.relDir === '') return true;
    if (track.rel_dir === entry.relDir) return true;
    return track.rel_dir.startsWith(`${entry.relDir}/`);
  });
}

export class SourceService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
  ) {}

  list(): AllowEntry[] {
    return (
      this.db.prepare('SELECT root_id, rel_dir FROM library_allowlist ORDER BY root_id, rel_dir').all() as {
        root_id: number;
        rel_dir: string;
      }[]
    ).map((row) => ({ rootId: row.root_id, relDir: row.rel_dir }));
  }

  replace(mode: 'all' | 'allowlist', allowGuestUploads: boolean, entries: AllowEntry[]): void {
    for (const entry of entries) {
      if (entry.relDir.includes('\\') || entry.relDir.includes('..')) {
        throw new HttpError(400, 'VALIDATION', 'Folder names cannot include \\ or ..');
      }
    }
    const run = this.db.transaction(() => {
      this.settings.set('source_mode', mode);
      this.settings.set('allow_guest_uploads', allowGuestUploads);
      this.db.prepare('DELETE FROM library_allowlist').run();
      const insert = this.db.prepare(
        'INSERT INTO library_allowlist(root_id, rel_dir, created_at) VALUES (?, ?, ?)',
      );
      for (const entry of entries) insert.run(entry.rootId, entry.relDir, Date.now());
    });
    run();
  }

  /** null means staff, or source_mode all: no extra filter. */
  scopeForGuest(userId: string): TrackScope | null {
    if (this.settings.get('source_mode') !== 'allowlist') return null;
    return {
      sql: `(
        t.uploaded_by = ?
        OR EXISTS (
          SELECT 1 FROM library_allowlist a
          WHERE a.root_id = t.root_id
            AND (
              a.rel_dir = ''
              OR t.rel_dir = a.rel_dir
              OR ${LIKE_CHILD}
            )
        )
      )`,
      params: [userId],
    };
  }

  assertCanAdd(track: { root_id: number; rel_dir: string; uploaded_by: string | null }, userId: string): void {
    if (this.settings.get('source_mode') !== 'allowlist') return;
    if (!trackAllowed(track, this.list(), userId)) {
      throw new HttpError(403, 'SOURCE_NOT_ALLOWED', 'That song is not in a folder guests can use');
    }
  }

  guestMayStream(userId: string, track: { id: number; root_id: number; rel_dir: string; uploaded_by: string | null }, partyId: string): boolean {
    if (this.settings.get('source_mode') !== 'allowlist') return true;
    const live = this.db
      .prepare(
        `SELECT 1 AS ok FROM queue_items WHERE party_id = ? AND track_id = ? AND status IN ('queued', 'playing')`,
      )
      .get(partyId, track.id);
    if (live) return true;
    return trackAllowed(track, this.list(), userId);
  }

  visibleCount(): number {
    if (this.settings.get('source_mode') !== 'allowlist') {
      const row = this.db.prepare('SELECT count(*) AS n FROM tracks WHERE missing = 0').get() as { n: number };
      return row.n;
    }
    const row = this.db
      .prepare(
        `SELECT count(*) AS n FROM tracks t WHERE t.missing = 0 AND EXISTS (
           SELECT 1 FROM library_allowlist a
           WHERE a.root_id = t.root_id
             AND (a.rel_dir = '' OR t.rel_dir = a.rel_dir OR ${LIKE_CHILD})
         )`,
      )
      .get() as { n: number };
    return row.n;
  }

  tree(): { id: number; label: string | null; path: string; folders: string[] }[] {
    const roots = this.db
      .prepare(`SELECT id, label, path FROM library_roots WHERE enabled = 1 ORDER BY id`)
      .all() as { id: number; label: string | null; path: string }[];
    return roots.map((root) => {
      const dirs = this.db
        .prepare(`SELECT DISTINCT rel_dir FROM tracks WHERE root_id = ? AND missing = 0 AND rel_dir != '' ORDER BY rel_dir`)
        .all(root.id) as { rel_dir: string }[];
      return { id: root.id, label: root.label, path: root.path, folders: dirs.map((dir) => dir.rel_dir) };
    });
  }
}
