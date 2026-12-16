import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { AUDIO_EXTENSIONS } from '@hrvatko-jukebox/shared';
import { HttpError } from '../http/errors.js';
import type { Logger } from '../logger.js';
import type { LiveHub } from './hub.js';
import type { LibraryService } from './library.js';
import { sanitiseFileName, sanitiseName } from './names.js';
import { isBlockedHost } from './radio.js';
import type { SettingsService } from './settings.js';
import { extractZip, ZipSlipError } from './zip-extract.js';

export const STREAMING_SITES_MESSAGE =
  "Streaming sites aren't supported – use a link to the actual music files.";

const AUDIO_EXT = new Set(AUDIO_EXTENSIONS.map((ext) => ext.toLowerCase()));
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const DEFAULT_MAX_FILES = 500;
const STALL_MS = 20_000;

export type ImportStatus = 'running' | 'done' | 'cancelled' | 'error';

export interface ImportJob {
  id: string;
  url: string;
  folder: string;
  status: ImportStatus;
  found: number;
  downloaded: number;
  skipped: number;
  failed: number;
  error: string | null;
  summary: string | null;
}

export function isStreamingSite(url: URL): boolean {
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  return (
    host === 'youtube.com' ||
    host === 'youtu.be' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'spotify.com' ||
    host === 'open.spotify.com' ||
    host.endsWith('.spotify.com')
  );
}

export function rewritePublicShare(url: URL): URL {
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const file = url.pathname.match(/\/file\/d\/([^/]+)/);
  if (host === 'drive.google.com' && file) {
    return new URL(`https://drive.google.com/uc?export=download&id=${file[1]}`);
  }
  if (host === 'drive.google.com' && url.pathname.includes('/drive/folders/')) {
    const id = url.pathname.match(/\/folders\/([^/?]+)/)?.[1];
    if (id) return new URL(`https://drive.google.com/embeddedfolderview?id=${id}#list`);
  }
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
    const next = new URL(url);
    next.searchParams.set('dl', '1');
    return next;
  }
  if (host === '1drv.ms' || host.includes('onedrive.live.com') || host.includes('sharepoint.com')) {
    const next = new URL(url);
    next.searchParams.set('download', '1');
    return next;
  }
  return url;
}

export function folderNameFromUrl(url: URL): string {
  const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || 'Imported');
  const base = last.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'Imported';
  return sanitiseName(base, 60);
}

export function isAudioPath(pathname: string): boolean {
  const ext = path.extname(pathname).slice(1).toLowerCase();
  return AUDIO_EXT.has(ext as (typeof AUDIO_EXTENSIONS)[number]);
}

export function collectAudioLinks(html: string, base: URL): string[] {
  const found = new Set<string>();
  const pattern = /<(?:a|audio)\b[^>]*(?:href|src)=["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    let resolved: URL;
    try {
      resolved = new URL(match[1], base);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.host !== base.host) continue;
    if (isAudioPath(resolved.pathname)) found.add(resolved.toString());
  }
  return [...found];
}

export function hostBlockedForImport(hostname: string, allowNas: boolean): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === '169.254.169.254') return true;
  if (allowNas) return false;
  return isBlockedHost(hostname);
}

export class ImportLinkService {
  private readonly jobs = new Map<string, { job: ImportJob; abort: AbortController }>();

  constructor(
    private readonly library: LibraryService,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
    private readonly log: Logger,
    private readonly version: string,
  ) {}

  start(rawUrl: string, folderName?: string): ImportJob {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new HttpError(400, 'VALIDATION', 'That is not a valid link');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new HttpError(400, 'VALIDATION', 'Use an http or https link');
    }
    if (isStreamingSite(url)) {
      throw new HttpError(400, 'STREAMING_SITE', STREAMING_SITES_MESSAGE);
    }
    if (hostBlockedForImport(url.hostname, this.allowNas())) {
      throw new HttpError(400, 'VALIDATION', 'Private and LAN links are blocked unless you allow your NAS in Settings');
    }
    const root = this.musicRoot();
    if (!root) throw new HttpError(400, 'VALIDATION', 'Add a music folder first');
    const folder = this.uniqueFolder(root.path, sanitiseName(folderName?.trim() || folderNameFromUrl(url), 60));
    const job: ImportJob = {
      id: randomUUID(),
      url: url.toString(),
      folder,
      status: 'running',
      found: 0,
      downloaded: 0,
      skipped: 0,
      failed: 0,
      error: null,
      summary: null,
    };
    const abort = new AbortController();
    this.jobs.set(job.id, { job, abort });
    this.publish(job);
    void this.run(job, url, root, abort.signal).catch((error: unknown) => {
      job.status = 'error';
      job.error = error instanceof Error ? error.message : String(error);
      this.publish(job);
    });
    return job;
  }

  cancel(id: string): ImportJob {
    const row = this.jobs.get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Import not found');
    row.abort.abort();
    row.job.status = 'cancelled';
    this.publish(row.job);
    return row.job;
  }

  get(id: string): ImportJob {
    const row = this.jobs.get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Import not found');
    return row.job;
  }

  private musicRoot() {
    return this.library.listRoots().find((root) => root.kind === 'folder' && root.enabled) ?? null;
  }

  private uniqueFolder(rootPath: string, base: string): string {
    let name = base || 'Imported';
    for (let n = 2; fs.existsSync(path.join(rootPath, name)); n += 1) name = `${base} (${n})`;
    fs.mkdirSync(path.join(rootPath, name), { recursive: true });
    return name;
  }

  private maxBytes(): number {
    const raw = this.settings.raw('import_max_bytes');
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_BYTES;
  }

  private maxFiles(): number {
    const raw = this.settings.raw('import_max_files');
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_FILES;
  }

  private allowNas(): boolean {
    const raw = this.settings.raw('import_allow_nas') as unknown;
    return raw === true || raw === 'true';
  }

  private publish(job: ImportJob): void {
    this.hub.broadcast(
      {
        type: 'import.progress',
        jobId: job.id,
        status: job.status,
        found: job.found,
        downloaded: job.downloaded,
        skipped: job.skipped,
        failed: job.failed,
        folder: job.folder,
        summary: job.summary,
        error: job.error,
      },
      'admin',
    );
  }

  private async run(job: ImportJob, start: URL, root: { id: number; path: string }, signal: AbortSignal): Promise<void> {
    const dest = path.join(root.path, job.folder);
    const urls = await this.discover(start, signal);
    job.found = urls.length;
    this.publish(job);
    let totalBytes = 0;
    for (const item of urls) {
      if (signal.aborted) {
        job.status = 'cancelled';
        this.publish(job);
        return;
      }
      if (job.downloaded >= this.maxFiles()) {
        job.skipped += 1;
        continue;
      }
      try {
        const saved = await this.downloadOne(item, dest, this.maxBytes() - totalBytes, signal);
        if (!saved.length) {
          job.skipped += 1;
          this.publish(job);
          continue;
        }
        for (const file of saved) {
          if (job.downloaded >= this.maxFiles() || totalBytes + file.bytes > this.maxBytes()) {
            fs.rmSync(file.path, { force: true });
            job.skipped += 1;
            continue;
          }
          if (!(await looksLikeAudio(file.path))) {
            fs.rmSync(file.path, { force: true });
            job.skipped += 1;
            continue;
          }
          if (this.library.findBySha256(file.sha)) {
            fs.rmSync(file.path, { force: true });
            job.skipped += 1;
            continue;
          }
          totalBytes += file.bytes;
          const trackId = await this.library.indexFile(root.id, file.path);
          if (trackId) this.library.setSha256(trackId, file.sha);
          job.downloaded += 1;
        }
        this.publish(job);
      } catch (error) {
        this.log.warn('import file failed', error);
        job.failed += 1;
        this.publish(job);
      }
    }
    try {
      await this.library.scanMany([root.id]);
    } catch {
      /* a folder watch scan may already be running */
    }
    job.status = 'done';
    job.summary = `Imported ${job.downloaded} songs into ${job.folder}`;
    this.hub.broadcast({ type: 'library.updated', rootId: root.id, dir: job.folder });
    this.publish(job);
  }

  private async discover(start: URL, signal: AbortSignal): Promise<string[]> {
    const rewritten = rewritePublicShare(start);
    const fetched = await this.fetchUrl(rewritten, signal);
    const type = fetched.type;
    const url = fetched.finalUrl;
    if (type.includes('zip') || url.pathname.toLowerCase().endsWith('.zip') || isAudioPath(url.pathname) || type.startsWith('audio/')) {
      return [url.toString()];
    }
    if (type.includes('html') || type.includes('text') || fetched.body.length < 2_000_000) {
      const html = fetched.body.toString('utf8');
      const links = collectAudioLinks(html, url);
      if (links.length) return links.slice(0, this.maxFiles());
    }
    if (isAudioPath(url.pathname)) return [url.toString()];
    return [url.toString()];
  }

  private async downloadOne(
    href: string,
    destDir: string,
    remaining: number,
    signal: AbortSignal,
  ): Promise<{ path: string; sha: string; bytes: number }[]> {
    const url = new URL(href);
    const fetched = await this.fetchUrl(url, signal, remaining);
    const name = sanitiseFileName(path.basename(fetched.finalUrl.pathname) || 'track.mp3');
    if (fetched.type.includes('zip') || name.toLowerCase().endsWith('.zip')) {
      return this.saveZip(fetched.body, destDir);
    }
    const file = uniquePath(destDir, name);
    fs.writeFileSync(file, fetched.body);
    return [{ path: file, sha: createHash('sha256').update(fetched.body).digest('hex'), bytes: fetched.body.length }];
  }

  private saveZip(body: Buffer, destDir: string): { path: string; sha: string; bytes: number }[] {
    const tmp = path.join(destDir, `.zip-${randomUUID()}`);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      const extracted = extractZip(body, tmp);
      const out: { path: string; sha: string; bytes: number }[] = [];
      for (const file of extracted.files) {
        if (!isAudioPath(file)) continue;
        const dest = uniquePath(destDir, sanitiseFileName(path.basename(file)));
        fs.renameSync(file, dest);
        const bytes = fs.statSync(dest).size;
        const sha = createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
        out.push({ path: dest, sha, bytes });
      }
      return out;
    } catch (error) {
      if (error instanceof ZipSlipError) throw new HttpError(400, 'VALIDATION', 'Zip path is not allowed');
      throw error;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  private async fetchUrl(
    start: URL,
    signal: AbortSignal,
    remaining = this.maxBytes(),
  ): Promise<{ body: Buffer; type: string; finalUrl: URL }> {
    let current = start;
    for (let hop = 0; hop < 5; hop += 1) {
      if (current.protocol !== 'http:' && current.protocol !== 'https:') {
        throw new HttpError(400, 'VALIDATION', 'Use an http or https link');
      }
      if (hostBlockedForImport(current.hostname, this.allowNas())) {
        throw new HttpError(400, 'VALIDATION', 'Private and LAN links are blocked unless you allow your NAS in Settings');
      }
      const timeout = AbortSignal.timeout(STALL_MS);
      const combined = AbortSignal.any([signal, timeout]);
      const response = await fetch(current, {
        redirect: 'manual',
        headers: { 'user-agent': `HrvatkoJukebox/${this.version}` },
        signal: combined,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new HttpError(400, 'VALIDATION', 'The link could not be followed');
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) throw new HttpError(400, 'VALIDATION', `Download failed (${response.status})`);
      const type = (response.headers.get('content-type') || '').toLowerCase();
      const body = await readCapped(response, remaining, combined);
      return { body, type, finalUrl: current };
    }
    throw new HttpError(400, 'VALIDATION', 'Too many redirects');
  }
}

async function readCapped(response: Response, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  while (true) {
    if (signal.aborted) throw new HttpError(400, 'CANCELLED', 'Import cancelled');
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, 'IMPORT_TOO_LARGE', 'Import is larger than the size limit');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function uniquePath(dir: string, fileName: string): string {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  let candidate = fileName;
  for (let n = 2; fs.existsSync(path.join(dir, candidate)); n += 1) candidate = `${base} (${n})${ext}`;
  return path.join(dir, candidate);
}

export async function looksLikeAudio(file: string): Promise<boolean> {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', file], {
      encoding: 'utf8',
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (out.trim()) return true;
  } catch {
    /* fall back to tags */
  }
  try {
    const tags = await parseFile(file, { duration: true });
    return Boolean(tags.format.duration);
  } catch {
    return false;
  }
}
