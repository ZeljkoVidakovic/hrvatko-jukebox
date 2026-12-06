import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { parseFile } from 'music-metadata';
import { AUDIO_EXTENSIONS } from '@hrvatko-jukebox/shared';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';
import type { LibraryService } from './library.js';
import { assertFreeDisk, sanitiseFileName, sanitiseName } from './names.js';
import type { QueueService } from './queue.js';
import type { SettingsService } from './settings.js';

export class UploadService {
  constructor(
    private readonly library: LibraryService,
    private readonly settings: SettingsService,
    private readonly queue: QueueService,
    private readonly hub: LiveHub,
    private readonly uploadsDir: string,
  ) {}

  rootDir(): string {
    return this.settings.raw('uploads_root_path') || this.uploadsDir;
  }

  ensureRoot(): number {
    const dir = this.rootDir();
    fs.mkdirSync(path.join(dir, '.tmp'), { recursive: true });
    const existing = this.library.listRoots().find((root) => root.kind === 'uploads');
    if (existing) return existing.id;
    return this.library.addRoot(dir, 'Uploads', 'uploads').id;
  }

  async save(options: {
    userId: string;
    nickname: string;
    filename: string;
    stream: Readable;
    isAdmin: boolean;
  }): Promise<{ trackId: number; duplicate: boolean }> {
    if (!options.isAdmin && !this.settings.get('allow_guest_uploads')) {
      throw new HttpError(403, 'UPLOAD_DISABLED', 'Uploads are turned off');
    }
    const ext = path.extname(options.filename).slice(1).toLowerCase();
    if (!AUDIO_EXTENSIONS.includes(ext as (typeof AUDIO_EXTENSIONS)[number])) {
      throw new HttpError(400, 'NOT_AUDIO', 'That file is not a supported audio type');
    }
    const free = fs.statfsSync(this.rootDir());
    try {
      assertFreeDisk(Number(free.bavail) * Number(free.bsize));
    } catch {
      throw new HttpError(507, 'DISK_SPACE', 'Not enough free disk space');
    }
    const maxBytes = this.settings.get('max_upload_mb') * 1024 * 1024;
    const rootId = this.ensureRoot();
    const folder = this.folderFor(options.userId, options.nickname);
    const tmp = path.join(this.rootDir(), '.tmp', randomUUID());
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      await pipeline(
        options.stream,
        async function* (source) {
          for await (const chunk of source) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
            bytes += buffer.length;
            if (bytes > maxBytes) throw new HttpError(413, 'UPLOAD_TOO_LARGE', 'File is larger than the upload limit');
            hash.update(buffer);
            yield buffer;
          }
        },
        fs.createWriteStream(tmp),
      );
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
    const sha = hash.digest('hex');
    const existing = this.library.findUpload(options.userId, sha);
    if (existing) {
      fs.rmSync(tmp, { force: true });
      return { trackId: existing, duplicate: true };
    }
    let tags;
    try {
      tags = await parseFile(tmp, { duration: true });
    } catch {
      tags = null;
    }
    if (!tags?.format.duration) {
      fs.rmSync(tmp, { force: true });
      throw new HttpError(400, 'NOT_AUDIO', 'That file does not look like playable audio');
    }
    const fileName = this.uniqueFile(folder, sanitiseFileName(path.basename(options.filename)));
    const destination = path.join(this.rootDir(), folder, fileName);
    return this.exclusive(options.userId, async () => {
      const limit = this.settings.get('max_uploads_per_user');
      const count = this.library.uploadCount(options.userId);
      if (limit != null && count >= limit) {
        fs.rmSync(tmp, { force: true });
        throw new HttpError(409, 'UPLOAD_QUOTA', 'Upload count reached');
      }
      const used = this.library.uploadBytes(options.userId);
      if (used + bytes > this.settings.get('guest_upload_quota_mb') * 1024 * 1024) {
        fs.rmSync(tmp, { force: true });
        throw new HttpError(409, 'UPLOAD_QUOTA', 'Upload size reached');
      }
      fs.renameSync(tmp, destination);
      try {
        const trackId = await this.library.indexFile(rootId, destination);
        if (!trackId) throw new HttpError(500, 'INTERNAL', 'Upload was not indexed');
        this.library.markUpload(trackId, options.userId, sha, bytes);
        this.hub.broadcast({ type: 'library.updated', rootId, dir: folder });
        const saved = this.library.getTrack(trackId);
        const dupes = this.library.duplicates({
          title: saved?.title || undefined,
          artist: saved?.artist || undefined,
          sha256: sha,
          exceptId: trackId,
        });
        return { trackId, duplicate: dupes.likely, matches: dupes.matches };
      } catch (error) {
        fs.rmSync(destination, { force: true });
        throw error;
      }
    });
  }

  private tails = new Map<string, Promise<void>>();

  private async exclusive<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(userId) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tails.set(
      userId,
      prev.then(() => gate, () => gate),
    );
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private folderFor(userId: string, nickname: string): string {
    const existing = this.library.uploadFolder(userId);
    if (existing) return existing;
    const base = sanitiseName(nickname, 40);
    let name = base;
    for (let n = 2; this.library.folderTaken(name); n += 1) name = `${base} (${n})`;
    fs.mkdirSync(path.join(this.rootDir(), name), { recursive: true });
    this.library.bindFolder(userId, name);
    return name;
  }

  private uniqueFile(folder: string, fileName: string): string {
    const ext = path.extname(fileName);
    const base = fileName.slice(0, fileName.length - ext.length);
    let candidate = fileName;
    for (let n = 2; fs.existsSync(path.join(this.rootDir(), folder, candidate)); n += 1) {
      candidate = `${base} (${n})${ext}`;
    }
    return candidate;
  }

  folders() {
    return this.library.listUploadFolders(this.rootDir());
  }

  renameFolder(id: number, folderName: string): void {
    const row = this.library.uploadFolderById(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Folder not found');
    const next = sanitiseName(folderName, 40);
    if (this.library.folderTaken(next) && next.toLowerCase() !== row.folder_name.toLowerCase()) {
      throw new HttpError(409, 'CONFLICT', 'That folder name is taken');
    }
    const from = path.join(this.rootDir(), row.folder_name);
    const to = path.join(this.rootDir(), next);
    if (from !== to) fs.renameSync(from, to);
    this.library.renameUploadFolder(row, next);
  }

  deleteFolder(id: number): void {
    const row = this.library.uploadFolderById(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Folder not found');
    const tracks = this.library.tracksInDir(row.root_id, row.folder_name);
    for (const track of tracks) this.queue.removeIfQueued(track.id);
    this.library.deleteUploadFolder(row);
    fs.rmSync(path.join(this.rootDir(), row.folder_name), { recursive: true, force: true });
  }

  deleteTrack(trackId: number): void {
    const track = this.library.getTrack(trackId);
    if (!track) throw new HttpError(404, 'NOT_FOUND', 'Track not found');
    const root = this.library.listRoots().find((item) => item.id === track.root_id);
    if (!root || root.kind !== 'uploads') {
      throw new HttpError(403, 'FORBIDDEN', 'Only an uploaded song can be deleted');
    }
    this.queue.removeIfQueued(trackId);
    this.library.deleteTrack(trackId);
    fs.rmSync(path.join(root.path, ...track.rel_path.split('/')), { force: true });
  }
}
