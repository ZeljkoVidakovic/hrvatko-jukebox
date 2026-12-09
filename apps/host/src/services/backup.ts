import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db/index.js';

export function freeBytes(dir: string): number {
  const stats = fs.statfsSync(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

export class BackupService {
  constructor(
    private readonly db: DB,
    private readonly dir: string,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  lowDisk(): boolean {
    try {
      return freeBytes(this.dir) < 2 * 1024 * 1024 * 1024;
    } catch {
      return false;
    }
  }

  /** SQLite VACUUM INTO. Fails if the destination already exists. */
  create(reason: 'daily' | 'event' | 'manual'): string {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
    const name = `hrvatko-jukebox-${stamp}${reason === 'event' ? '-event' : ''}.db`;
    const dest = path.join(this.dir, name);
    this.db.exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`);
    this.prune();
    return dest;
  }

  stageRestore(name: string): string {
    if (name !== path.basename(name) || !name.endsWith('.db')) {
      throw new Error('BAD_BACKUP');
    }
    const src = path.join(this.dir, name);
    if (!fs.existsSync(src)) throw new Error('MISSING_BACKUP');
    const dest = path.join(path.dirname(this.dir), 'restore-pending.db');
    fs.copyFileSync(src, dest);
    return dest;
  }

  list(): string[] {
    return fs
      .readdirSync(this.dir)
      .filter((name) => name.endsWith('.db'))
      .sort();
  }

  private prune(): void {
    const files = this.list().filter((name) => !name.includes('-event'));
    const extra = files.slice(0, Math.max(0, files.length - 14));
    for (const name of extra) fs.rmSync(path.join(this.dir, name), { force: true });
  }
}
