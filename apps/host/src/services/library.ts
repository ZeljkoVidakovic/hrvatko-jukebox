import { watch, type FSWatcher } from 'chokidar';
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { Logger } from '../logger.js';
import { artHash, imageMime, readTags } from './metadata.js';
import { listHostFolders } from './fs-browse.js';
import { fallbackNames, relativeParts, walkAudioFiles } from './scanner.js';

export interface LibraryRoot {
  id: number;
  path: string;
  label: string | null;
  kind: 'folder' | 'uploads';
  enabled: number;
  lastScanAt: number | null;
  lastScanStatus: string | null;
}

export interface TrackRow {
  id: number;
  root_id: number;
  rel_path: string;
  rel_dir: string;
  size: number;
  mtime_ms: number;
  sha256: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  track_no: number | null;
  disc_no: number | null;
  year: number | null;
  genre: string | null;
  duration_ms: number | null;
  codec: string | null;
  bitrate: number | null;
  art_hash: string | null;
  uploaded_by: string | null;
  added_at: number;
  missing: number;
}

export interface ScanProgress {
  running: boolean;
  rootId: number | null;
  scanned: number;
  total: number | null;
  added: number;
  updated: number;
  skipped: number;
  missing: number;
  error: string | null;
}

export interface ScanCounts {
  added: number;
  updated: number;
  skipped: number;
  missing: number;
  scanned: number;
}

const EMPTY_PROGRESS: ScanProgress = {
  running: false,
  rootId: null,
  scanned: 0,
  total: null,
  added: 0,
  updated: 0,
  skipped: 0,
  missing: 0,
  error: null,
};

export class LibraryService {
  progress: ScanProgress = { ...EMPTY_PROGRESS };
  private watchers = new Map<number, FSWatcher>();
  private timers = new Map<number, NodeJS.Timeout>();

  constructor(
    private readonly db: DB,
    private readonly artDir: string,
    private readonly log: Logger,
    private readonly disableWatch: boolean,
  ) {}

  close(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const watcher of this.watchers.values()) void watcher.close();
    this.watchers.clear();
  }

  listRoots(): LibraryRoot[] {
    const rows = this.db
      .prepare(
        `SELECT id, path, label, kind, enabled, last_scan_at AS lastScanAt, last_scan_status AS lastScanStatus
         FROM library_roots ORDER BY id`,
      )
      .all() as LibraryRoot[];
    return rows;
  }

  addRoot(folder: string, label?: string, kind: 'folder' | 'uploads' = 'folder'): LibraryRoot {
    const resolved = path.resolve(folder);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new HttpError(400, 'VALIDATION', 'Path is not a directory on the host');
    }
    const key = rootKey(resolved);
    for (const root of this.listRoots()) {
      const other = rootKey(root.path);
      if (other === key) return this.listRoots().find((item) => item.id === root.id)!;
      if (key.startsWith(`${other}${path.sep}`) || other.startsWith(`${key}${path.sep}`)) {
        throw new HttpError(409, 'CONFLICT', 'That folder overlaps a library root that is already added');
      }
    }
    const info = this.db
      .prepare(
        `INSERT INTO library_roots(path, label, kind, enabled) VALUES (?, ?, ?, 1)
         ON CONFLICT(path) DO UPDATE SET label = coalesce(excluded.label, library_roots.label), enabled = 1
         RETURNING id`,
      )
      .get(resolved, label?.trim() || path.basename(resolved), kind) as { id: number };
    this.watchRoot(info.id, resolved);
    return this.listRoots().find((root) => root.id === info.id)!;
  }

  removeRoot(id: number): void {
    const watcher = this.watchers.get(id);
    if (watcher) void watcher.close();
    this.watchers.delete(id);
    const result = this.db.prepare('DELETE FROM library_roots WHERE id = ?').run(id);
    if (result.changes === 0) throw new HttpError(404, 'NOT_FOUND', 'Library root not found');
  }

  watchAll(): void {
    if (this.disableWatch) return;
    for (const root of this.listRoots()) {
      if (root.enabled) this.watchRoot(root.id, root.path);
    }
  }

  private watchRoot(id: number, folder: string): void {
    if (this.disableWatch || this.watchers.has(id)) return;
    const watcher = watch(folder, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
      ignored: (watched) => path.basename(watched).startsWith('.'),
    });
    const schedule = () => {
      const prev = this.timers.get(id);
      if (prev) clearTimeout(prev);
      this.timers.set(
        id,
        setTimeout(() => {
          void this.scanRoot(id).catch((error: unknown) => {
            this.log.warn('watch rescan failed', { id, error });
          });
        }, 500),
      );
    };
    watcher.on('add', schedule).on('change', schedule).on('unlink', schedule);
    this.watchers.set(id, watcher);
  }

  async indexFile(rootId: number, file: string): Promise<number | null> {
    const root = this.db.prepare('SELECT * FROM library_roots WHERE id = ?').get(rootId) as
      | { id: number; path: string }
      | undefined;
    if (!root) return null;
    await this.ingest(root.id, root.path, file);
    const rel = relativeParts(root.path, file).relPath;
    const row = this.db.prepare('SELECT id FROM tracks WHERE root_id = ? AND rel_path = ?').get(rootId, rel) as
      | { id: number }
      | undefined;
    return row?.id ?? null;
  }

  duplicates(query: { title?: string; artist?: string; sha256?: string; exceptId?: number }): {
    likely: boolean;
    matches: { id: number; title: string; artist: string; album: string; relPath: string }[];
  } {
    const sha = query.sha256?.trim().toLowerCase() ?? '';
    const title = query.title?.trim().toLocaleLowerCase('hr') ?? '';
    const artist = query.artist?.trim().toLocaleLowerCase('hr') ?? '';
    const rows = this.db
      .prepare(
        `SELECT id, title, artist, album, rel_path, sha256 FROM tracks WHERE missing = 0`,
      )
      .all() as { id: number; title: string; artist: string; album: string; rel_path: string; sha256: string | null }[];
    const matches = rows.filter((row) => {
      if (query.exceptId && row.id === query.exceptId) return false;
      if (sha && row.sha256 === sha) return true;
      if (!title) return false;
      const sameTitle = (row.title || '').toLocaleLowerCase('hr') === title;
      if (!sameTitle) return false;
      if (!artist) return true;
      return (row.artist || '').toLocaleLowerCase('hr') === artist;
    });
    const limited = matches.slice(0, 20).map((row) => ({
      id: row.id,
      title: row.title || '',
      artist: row.artist || '',
      album: row.album,
      relPath: row.rel_path,
    }));
    const likely = limited.some((row) => {
      const source = matches.find((item) => item.id === row.id);
      if (!source) return false;
      if (sha && source.sha256 === sha) return true;
      return Boolean(
        title &&
          artist &&
          (source.title || '').toLocaleLowerCase('hr') === title &&
          (source.artist || '').toLocaleLowerCase('hr') === artist,
      );
    });
    return { likely, matches: limited };
  }

  async scanMany(ids: number[]): Promise<void> {
    if (this.progress.running) throw new HttpError(409, 'CONFLICT', 'A scan is already running');
    this.progress = { ...EMPTY_PROGRESS, running: true, rootId: ids[0] ?? null };
    try {
      for (const id of ids) {
        await this.scanRoot(id, true);
      }
    } catch (error) {
      this.progress.error = error instanceof Error ? error.message : 'Scan failed';
      this.log.error('scan failed', error);
    } finally {
      this.progress.running = false;
    }
  }

  async scanRoot(rootId: number, nested = false): Promise<ScanCounts> {
    const root = this.db.prepare('SELECT * FROM library_roots WHERE id = ?').get(rootId) as
      | { id: number; path: string; enabled: number }
      | undefined;
    if (!root) throw new HttpError(404, 'NOT_FOUND', 'Library root not found');
    if (!nested) {
      if (this.progress.running) throw new HttpError(409, 'CONFLICT', 'A scan is already running');
      this.progress = { ...EMPTY_PROGRESS, running: true, rootId };
    }
    const counts: ScanCounts = { added: 0, updated: 0, skipped: 0, missing: 0, scanned: 0 };
    try {
      if (!fs.existsSync(root.path)) {
        const marked = this.db
          .prepare('UPDATE tracks SET missing = 1 WHERE root_id = ? AND missing = 0')
          .run(rootId);
        counts.missing = marked.changes;
        this.db
          .prepare(`UPDATE library_roots SET last_scan_at = ?, last_scan_status = 'offline' WHERE id = ?`)
          .run(Date.now(), rootId);
        return counts;
      }
      const files = await walkAudioFiles(root.path);
      this.progress.total = (this.progress.total ?? 0) + files.length;
      const seen = new Set<string>();
      for (const file of files) {
        const result = await this.ingest(root.id, root.path, file);
        seen.add(result.relPath);
        counts.scanned += 1;
        counts[result.action] += 1;
        this.progress.scanned += 1;
        this.progress[result.action] += 1;
        if (counts.scanned % 25 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      const existing = this.db
        .prepare('SELECT id, rel_path FROM tracks WHERE root_id = ? AND missing = 0')
        .all(rootId) as { id: number; rel_path: string }[];
      const markMissing = this.db.prepare('UPDATE tracks SET missing = 1 WHERE id = ?');
      const hide = this.db.transaction(() => {
        for (const row of existing) {
          if (!seen.has(row.rel_path)) {
            markMissing.run(row.id);
            counts.missing += 1;
            this.progress.missing += 1;
          }
        }
      });
      hide();
      this.db
        .prepare(`UPDATE library_roots SET last_scan_at = ?, last_scan_status = 'ok' WHERE id = ?`)
        .run(Date.now(), rootId);
      return counts;
    } finally {
      if (!nested) this.progress.running = false;
    }
  }

  private async ingest(
    rootId: number,
    rootPath: string,
    file: string,
  ): Promise<{ relPath: string; action: 'added' | 'updated' | 'skipped' }> {
    const stat = fs.statSync(file);
    const { relPath, relDir } = relativeParts(rootPath, file);
    const current = this.db
      .prepare('SELECT id, size, mtime_ms FROM tracks WHERE root_id = ? AND rel_path = ?')
      .get(rootId, relPath) as { id: number; size: number; mtime_ms: number } | undefined;
    if (current && current.size === stat.size && current.mtime_ms === Math.round(stat.mtimeMs)) {
      if (this.db.prepare('SELECT missing FROM tracks WHERE id = ?').get(current.id) as { missing: number }) {
        this.db.prepare('UPDATE tracks SET missing = 0 WHERE id = ? AND missing = 1').run(current.id);
      }
      return { relPath, action: 'skipped' };
    }
    const names = fallbackNames(relPath);
    let tags;
    try {
      tags = await readTags(file, names);
    } catch (error) {
      this.log.warn('metadata failed', { file, error });
      tags = {
        title: names.title,
        artist: names.artist,
        album: '',
        albumArtist: '',
        trackNo: null,
        discNo: null,
        year: null,
        genre: '',
        durationMs: null,
        codec: path.extname(file).slice(1).toLowerCase() || null,
        bitrate: null,
        picture: null,
      };
    }
    const hash = tags.picture ? this.saveArt(tags.picture) : null;
    const now = Date.now();
    if (!current) {
      this.db
        .prepare(
          `INSERT INTO tracks(
            root_id, rel_path, rel_dir, size, mtime_ms, title, artist, album, album_artist,
            track_no, disc_no, year, genre, duration_ms, codec, bitrate, art_hash, added_at, missing
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        )
        .run(
          rootId,
          relPath,
          relDir,
          stat.size,
          Math.round(stat.mtimeMs),
          tags.title,
          tags.artist,
          tags.album,
          tags.albumArtist,
          tags.trackNo,
          tags.discNo,
          tags.year,
          tags.genre,
          tags.durationMs,
          tags.codec,
          tags.bitrate,
          hash,
          now,
        );
      return { relPath, action: 'added' };
    }
    this.db
      .prepare(
        `UPDATE tracks SET size=?, mtime_ms=?, rel_dir=?, title=?, artist=?, album=?, album_artist=?,
          track_no=?, disc_no=?, year=?, genre=?, duration_ms=?, codec=?, bitrate=?, art_hash=?, missing=0
         WHERE id=?`,
      )
      .run(
        stat.size,
        Math.round(stat.mtimeMs),
        relDir,
        tags.title,
        tags.artist,
        tags.album,
        tags.albumArtist,
        tags.trackNo,
        tags.discNo,
        tags.year,
        tags.genre,
        tags.durationMs,
        tags.codec,
        tags.bitrate,
        hash,
        current.id,
      );
    return { relPath, action: 'updated' };
  }

  private saveArt(bytes: Buffer): string {
    const hash = artHash(bytes);
    const dest = path.join(this.artDir, `${hash}.jpg`);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, bytes);
    return hash;
  }

  search(
    q: string,
    limit: number,
    offset: number,
    scope?: { sql: string; params: (string | number)[] } | null,
  ): { tracks: TrackRow[]; total: number } {
    const match = toFtsQuery(q);
    if (!match) return this.listTracks('title', limit, offset, scope);
    const extra = scope ? ` AND ${scope.sql}` : '';
    const params = scope?.params ?? [];
    const total = this.db
      .prepare(
        `SELECT count(*) AS n FROM tracks t JOIN tracks_fts ON tracks_fts.rowid = t.id
         WHERE tracks_fts MATCH ? AND t.missing = 0${extra}`,
      )
      .get(match, ...params) as { n: number };
    const tracks = this.db
      .prepare(
        `SELECT t.* FROM tracks t JOIN tracks_fts ON tracks_fts.rowid = t.id
         WHERE tracks_fts MATCH ? AND t.missing = 0${extra}
         ORDER BY bm25(tracks_fts) LIMIT ? OFFSET ?`,
      )
      .all(match, ...params, limit, offset) as TrackRow[];
    return { tracks, total: total.n };
  }

  listTracks(
    sort: string,
    limit: number,
    offset: number,
    scope?: { sql: string; params: (string | number)[] } | null,
  ): { tracks: TrackRow[]; total: number } {
    const column = sort === 'artist' ? 't.artist' : sort === 'added' ? 't.added_at' : 't.title';
    const extra = scope ? ` AND ${scope.sql}` : '';
    const params = scope?.params ?? [];
    const total = this.db
      .prepare(`SELECT count(*) AS n FROM tracks t WHERE t.missing = 0${extra}`)
      .get(...params) as { n: number };
    const tracks = this.db
      .prepare(`SELECT t.* FROM tracks t WHERE t.missing = 0${extra} ORDER BY ${column} COLLATE NOCASE LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as TrackRow[];
    return { tracks, total: total.n };
  }

  getTrack(id: number): TrackRow | undefined {
    return this.db.prepare('SELECT * FROM tracks WHERE id = ?').get(id) as TrackRow | undefined;
  }

  artists(scope?: { sql: string; params: (string | number)[] } | null): { name: string; tracks: number }[] {
    const extra = scope ? ` AND ${scope.sql}` : '';
    return this.db
      .prepare(
        `SELECT t.artist AS name, count(*) AS tracks FROM tracks t
         WHERE t.missing = 0 AND t.artist IS NOT NULL AND t.artist != ''${extra}
         GROUP BY t.artist COLLATE NOCASE ORDER BY t.artist COLLATE NOCASE`,
      )
      .all(...(scope?.params ?? [])) as { name: string; tracks: number }[];
  }

  albums(scope?: { sql: string; params: (string | number)[] } | null): { id: string; artist: string; album: string; tracks: number }[] {
    const extra = scope ? ` AND ${scope.sql}` : '';
    const rows = this.db
      .prepare(
        `SELECT coalesce(t.album_artist, t.artist, '') AS artist, coalesce(t.album, '') AS album, count(*) AS tracks
         FROM tracks t WHERE t.missing = 0 AND t.album IS NOT NULL AND t.album != ''${extra}
         GROUP BY t.album COLLATE NOCASE, artist COLLATE NOCASE
         ORDER BY t.album COLLATE NOCASE`,
      )
      .all(...(scope?.params ?? [])) as { artist: string; album: string; tracks: number }[];
    return rows.map((row) => ({ ...row, id: albumKey(row.artist, row.album) }));
  }

  albumTracks(id: string): TrackRow[] {
    const decoded = decodeAlbumKey(id);
    if (!decoded) return [];
    return this.db
      .prepare(
        `SELECT * FROM tracks WHERE missing = 0 AND coalesce(album, '') = ? AND coalesce(album_artist, artist, '') = ?
         ORDER BY disc_no, track_no, title COLLATE NOCASE`,
      )
      .all(decoded.album, decoded.artist) as TrackRow[];
  }

  folders(
    rootId: number,
    dir: string,
    scope?: { sql: string; params: (string | number)[] } | null,
  ): { subfolders: { name: string; trackCount: number; selectable: boolean }[]; tracks: TrackRow[] } {
    const root = this.listRoots().find((item) => item.id === rootId);
    if (!root) throw new HttpError(404, 'NOT_FOUND', 'Library root not found');
    const extra = scope ? ` AND ${scope.sql}` : '';
    const rows = this.db
      .prepare(`SELECT rel_dir FROM tracks t WHERE t.root_id = ? AND t.missing = 0 AND t.rel_dir != ''${extra}`)
      .all(rootId, ...(scope?.params ?? [])) as { rel_dir: string }[];
    const counts = new Map<string, number>();
    for (const row of rows) {
      const name = childFolder(row.rel_dir, dir);
      if (!name) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const tracks = this.db
      .prepare(
        `SELECT t.* FROM tracks t WHERE t.root_id = ? AND t.rel_dir = ? AND t.missing = 0${extra} ORDER BY t.title COLLATE NOCASE`,
      )
      .all(rootId, dir, ...(scope?.params ?? [])) as TrackRow[];
    const subfolders = [...counts.entries()]
      .map(([name, trackCount]) => ({ name, trackCount, selectable: trackCount > 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { subfolders, tracks };
  }

  random(limit: number, scope?: { sql: string; params: (string | number)[] } | null): TrackRow[] {
    const extra = scope ? ` AND ${scope.sql}` : '';
    return this.db
      .prepare(`SELECT t.* FROM tracks t WHERE t.missing = 0${extra} ORDER BY random() LIMIT ?`)
      .all(...(scope?.params ?? []), limit) as TrackRow[];
  }

  readArt(hash: string): { bytes: Buffer; mime: string } | null {
    if (!/^[a-f0-9]{40}$/i.test(hash)) return null;
    const file = path.join(this.artDir, `${hash}.jpg`);
    if (!fs.existsSync(file)) return null;
    const bytes = fs.readFileSync(file);
    return { bytes, mime: imageMime(bytes) };
  }

  browseFs(folder?: string) {
    return listHostFolders(folder);
  }

  findBySha256(sha256: string): number | null {
    const row = this.db.prepare('SELECT id FROM tracks WHERE sha256 = ? AND missing = 0').get(sha256) as
      | { id: number }
      | undefined;
    return row?.id ?? null;
  }

  setSha256(trackId: number, sha256: string): void {
    this.db.prepare('UPDATE tracks SET sha256 = ? WHERE id = ?').run(sha256, trackId);
  }

  findUpload(userId: string, sha256: string): number | null {
    const row = this.db.prepare('SELECT track_id FROM uploads WHERE user_id = ? AND sha256 = ?').get(userId, sha256) as
      | { track_id: number }
      | undefined;
    return row?.track_id ?? null;
  }

  uploadCount(userId: string): number {
    return (this.db.prepare('SELECT count(*) AS n FROM uploads WHERE user_id = ?').get(userId) as { n: number }).n;
  }

  uploadBytes(userId: string): number {
    return (this.db.prepare('SELECT coalesce(sum(bytes), 0) AS n FROM uploads WHERE user_id = ?').get(userId) as { n: number }).n;
  }

  findByRel(rootId: number, relPath: string): TrackRow | undefined {
    return this.db.prepare('SELECT * FROM tracks WHERE root_id = ? AND rel_path = ?').get(rootId, relPath) as
      | TrackRow
      | undefined;
  }

  markUpload(trackId: number, userId: string, sha256: string, bytes: number): void {
    this.db.prepare('UPDATE tracks SET uploaded_by = ?, sha256 = ? WHERE id = ?').run(userId, sha256, trackId);
    this.db
      .prepare('INSERT INTO uploads(user_id, track_id, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, trackId, sha256, bytes, Date.now());
  }

  uploadFolder(userId: string): string | null {
    const row = this.db.prepare('SELECT folder_name FROM upload_folders WHERE user_id = ?').get(userId) as
      | { folder_name: string }
      | undefined;
    return row?.folder_name ?? null;
  }

  folderTaken(name: string): boolean {
    const key = name.toLocaleLowerCase('hr');
    const rows = this.db.prepare('SELECT folder_name FROM upload_folders').all() as { folder_name: string }[];
    return rows.some((row) => row.folder_name.toLocaleLowerCase('hr') === key);
  }

  bindFolder(userId: string, folderName: string): void {
    this.db
      .prepare('INSERT INTO upload_folders(user_id, folder_name, created_at) VALUES (?, ?, ?)')
      .run(userId, folderName, Date.now());
  }

  uploadFolderById(id: number): { id: number; user_id: string; folder_name: string; root_id: number } | undefined {
    const row = this.db.prepare('SELECT * FROM upload_folders WHERE id = ?').get(id) as
      | { id: number; user_id: string; folder_name: string }
      | undefined;
    if (!row) return undefined;
    const root = this.listRoots().find((item) => item.kind === 'uploads');
    if (!root) return undefined;
    return { ...row, root_id: root.id };
  }

  renameUploadFolder(row: { id: number; folder_name: string; root_id: number }, next: string): void {
    const tracks = this.db
      .prepare('SELECT id, rel_path, rel_dir FROM tracks WHERE root_id = ? AND (rel_dir = ? OR rel_dir LIKE ?)')
      .all(row.root_id, row.folder_name, `${row.folder_name}/%`) as { id: number; rel_path: string; rel_dir: string }[];
    const update = this.db.prepare('UPDATE tracks SET rel_path = ?, rel_dir = ? WHERE id = ?');
    for (const track of tracks) {
      const relPath = track.rel_path.startsWith(`${row.folder_name}/`)
        ? `${next}${track.rel_path.slice(row.folder_name.length)}`
        : track.rel_path;
      const relDir =
        track.rel_dir === row.folder_name || track.rel_dir.startsWith(`${row.folder_name}/`)
          ? `${next}${track.rel_dir.slice(row.folder_name.length)}`
          : track.rel_dir;
      update.run(relPath, relDir, track.id);
    }
    this.db.prepare('UPDATE upload_folders SET folder_name = ? WHERE id = ?').run(next, row.id);
  }

  tracksInDir(rootId: number, dir: string): { id: number }[] {
    return this.db
      .prepare('SELECT id FROM tracks WHERE root_id = ? AND (rel_dir = ? OR rel_dir LIKE ?)')
      .all(rootId, dir, `${dir}/%`) as { id: number }[];
  }

  deleteUploadFolder(row: { id: number; folder_name: string; root_id: number; user_id: string }): void {
    const tracks = this.tracksInDir(row.root_id, row.folder_name);
    for (const track of tracks) this.deleteTrack(track.id);
    this.db.prepare('DELETE FROM upload_folders WHERE id = ?').run(row.id);
  }

  deleteTrack(trackId: number): void {
    this.db.prepare('DELETE FROM uploads WHERE track_id = ?').run(trackId);
    this.db.prepare('UPDATE tracks SET missing = 1 WHERE id = ?').run(trackId);
  }

  uniqueDirs(rootId: number): string[] {
    const rows = this.db
      .prepare(`SELECT DISTINCT rel_dir FROM tracks WHERE root_id = ? AND missing = 0 ORDER BY rel_dir COLLATE NOCASE`)
      .all(rootId) as { rel_dir: string }[];
    return rows.map((row) => row.rel_dir);
  }

  moveTracks(trackIds: number[], destRootId: number, destDir: string): { moved: number } {
    const destRoot = this.requireRoot(destRootId);
    const destRel = sanitiseRelDir(destDir);
    const destFolder = absUnderRoot(destRoot.path, destRel || '.');
    fs.mkdirSync(destFolder, { recursive: true });
    let moved = 0;
    for (const id of trackIds) {
      const track = this.getTrack(id);
      if (!track || track.missing === 1) continue;
      const srcRoot = this.requireRoot(track.root_id);
      const from = absUnderRoot(srcRoot.path, track.rel_path);
      const base = path.posix.basename(track.rel_path);
      const relPath = destRel ? `${destRel}/${base}` : base;
      const to = absUnderRoot(destRoot.path, relPath);
      if (from !== to) {
        if (fs.existsSync(to)) throw new HttpError(409, 'CONFLICT', 'A file with that name is already in the folder');
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
      this.db.prepare('UPDATE tracks SET root_id = ?, rel_path = ?, rel_dir = ? WHERE id = ?').run(destRoot.id, relPath, destRel, id);
      moved += 1;
    }
    return { moved };
  }

  mergeFolders(rootId: number, fromDir: string, toDir: string): { moved: number } {
    const from = sanitiseRelDir(fromDir);
    const to = sanitiseRelDir(toDir);
    if (!from || !to) throw new HttpError(400, 'VALIDATION', 'Choose two folders');
    if (from === to) return { moved: 0 };
    const ids = this.tracksInDir(rootId, from).map((row) => row.id);
    return this.moveTracks(ids, rootId, to);
  }

  deleteTracks(trackIds: number[]): { deleted: number } {
    let deleted = 0;
    for (const id of trackIds) {
      const track = this.getTrack(id);
      if (!track) continue;
      const root = this.requireRoot(track.root_id);
      const file = absUnderRoot(root.path, track.rel_path);
      if (fs.existsSync(file)) fs.unlinkSync(file);
      this.deleteTrack(id);
      deleted += 1;
    }
    return { deleted };
  }

  private requireRoot(id: number): LibraryRoot {
    const root = this.listRoots().find((item) => item.id === id);
    if (!root) throw new HttpError(404, 'NOT_FOUND', 'Library folder not found');
    return root;
  }

  listUploadFolders(
    rootDir: string,
  ): { id: number; folderName: string; nickname: string; files: number; bytes: number; path: string }[] {
    const rows = this.db
      .prepare(
        `SELECT f.id, f.folder_name, u.nickname,
                (SELECT count(*) FROM uploads up WHERE up.user_id = f.user_id) AS files,
                (SELECT coalesce(sum(bytes), 0) FROM uploads up WHERE up.user_id = f.user_id) AS bytes
         FROM upload_folders f JOIN users u ON u.id = f.user_id
         ORDER BY f.folder_name`,
      )
      .all() as { id: number; folder_name: string; nickname: string; files: number; bytes: number }[];
    return rows.map((row) => ({
      id: row.id,
      folderName: row.folder_name,
      nickname: row.nickname,
      files: row.files,
      bytes: row.bytes,
      path: path.join(rootDir, row.folder_name),
    }));
  }
}

function childFolder(relDir: string, parent: string): string | null {
  if (!parent) return relDir.split('/')[0] || null;
  const prefix = `${parent}/`;
  if (relDir === parent || !relDir.startsWith(prefix)) return null;
  const rest = relDir.slice(prefix.length);
  return rest.split('/')[0] || null;
}

export function toFtsQuery(q: string): string | null {
  const terms = q
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length > 0 && !/^(AND|OR|NOT)$/i.test(term));
  if (terms.length === 0) return null;
  return terms.map((term) => `${term}*`).join(' ');
}

export function albumKey(artist: string, album: string): string {
  return Buffer.from(`${artist}\n${album}`, 'utf8').toString('base64url');
}

export function decodeAlbumKey(id: string): { artist: string; album: string } | null {
  try {
    const text = Buffer.from(id, 'base64url').toString('utf8');
    const split = text.indexOf('\n');
    if (split < 0) return null;
    return { artist: text.slice(0, split), album: text.slice(split + 1) };
  } catch {
    return null;
  }
}

function rootKey(folder: string): string {
  const resolved = path.resolve(folder);
  return process.platform === 'win32' ? resolved.toLocaleLowerCase('en-US') : resolved;
}

function sanitiseRelDir(dir: string): string {
  return dir
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

function absUnderRoot(rootPath: string, relPath: string): string {
  const parts = relPath.replaceAll('\\', '/').split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) {
    throw new HttpError(403, 'FORBIDDEN', 'That path is outside the library');
  }
  const resolved = path.resolve(rootPath, ...parts);
  const root = path.resolve(rootPath);
  const fileKey = rootKey(resolved);
  const rootKeyValue = rootKey(root);
  if (fileKey !== rootKeyValue && !fileKey.startsWith(`${rootKeyValue}${path.sep}`)) {
    throw new HttpError(403, 'FORBIDDEN', 'That path is outside the library');
  }
  return resolved;
}

export function presentTrack(row: TrackRow) {
  const ext = path.posix.extname(row.rel_path).slice(1).toLowerCase();
  const browser = new Set(['mp3', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac']);
  return {
    id: row.id,
    title: row.title || path.posix.basename(row.rel_path),
    artist: row.artist || '',
    album: row.album || '',
    albumArtist: row.album_artist || '',
    durationMs: row.duration_ms,
    artHash: row.art_hash,
    rootId: row.root_id,
    relDir: row.rel_dir,
    relPath: row.rel_path,
    codec: row.codec,
    bitrate: row.bitrate,
    year: row.year,
    genre: row.genre,
    trackNo: row.track_no,
    browserPlayable: browser.has(ext),
    missing: row.missing === 1,
  };
}
