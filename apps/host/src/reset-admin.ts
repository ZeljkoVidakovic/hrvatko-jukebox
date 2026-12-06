import { resolvePaths } from './paths.js';
import { openDatabase } from './db/index.js';

const paths = resolvePaths();
const db = openDatabase(paths.dbPath);
const removed = db.prepare(`DELETE FROM settings WHERE key = 'admin_password_hash'`).run();
db.prepare('DELETE FROM admin_sessions').run();
db.close();
console.log(
  removed.changes
    ? 'Admin password cleared. Open http://localhost:8787/setup on this computer to choose a new one.'
    : 'No admin password was set.',
);
