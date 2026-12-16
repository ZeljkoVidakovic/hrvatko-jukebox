import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePaths } from './paths.js';
import { openDatabase } from './db/index.js';

export function resetAdminPassword(dataDir: string): { code: number; message: string } {
  const lockFile = path.join(dataDir, 'host.lock');
  try {
    const pid = Number(fs.readFileSync(lockFile, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return {
          code: 1,
          message: 'Quit Hrvatko Jukebox from the tray first, then run Reset admin password again.',
        };
      } catch {
        fs.rmSync(lockFile, { force: true });
      }
    }
  } catch {
    /* no lock */
  }

  const dbPath = path.join(dataDir, 'hrvatko-jukebox.db');
  if (!fs.existsSync(dbPath)) {
    return { code: 1, message: 'No jukebox data found in this folder.' };
  }
  const db = openDatabase(dbPath);
  const removed = db.prepare(`DELETE FROM settings WHERE key = 'admin_password_hash'`).run();
  try {
    db.prepare('DELETE FROM admin_sessions').run();
  } catch {
    /* older schema */
  }
  try {
    db.prepare(`DELETE FROM staff_sessions WHERE staff_id IN (SELECT id FROM staff WHERE role = 'owner')`).run();
    db.prepare(`UPDATE staff SET secret_hash = '' WHERE role = 'owner'`).run();
  } catch {
    /* staff tables may be missing on a very old data dir */
  }
  db.close();
  return {
    code: 0,
    message: removed.changes
      ? 'Admin password cleared. Open http://localhost:8787 on this computer to choose a new one. Music and settings are kept.'
      : 'No admin password was set.',
  };
}

const started = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (started) {
  const result = resetAdminPassword(resolvePaths().dataDir);
  if (result.code) console.error(result.message);
  else console.log(result.message);
  process.exit(result.code);
}
