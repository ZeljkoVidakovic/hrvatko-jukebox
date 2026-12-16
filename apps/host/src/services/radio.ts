import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import { fetchCapped } from '../radio-sources/http.js';
import { fetchSource, sha1 } from '../radio-sources/parse.js';
import { isHttpUrl, type StationInput } from '../radio-sources/types.js';
import { isPrivateIPv4 } from './net.js';
import { toFtsQuery } from './library.js';
import type { LiveHub } from './hub.js';
import { LiveRelay } from './live-relay.js';
import type { PlayerService } from './player.js';
import type { QueueService } from './queue.js';
import { weeklyRefetchDue } from './radio-schedule.js';
import type { SettingsService } from './settings.js';
import type { StreamTokens } from './stream-token.js';

export interface RadioSourceRow {
  id: number;
  name: string;
  type: string;
  config: string;
  enabled: number;
  is_builtin: number;
  last_fetched_at: number | null;
  last_status: string;
  last_error: string | null;
  station_count: number;
}

export class RadioService {
  readonly relay = new LiveRelay();
  offline = false;
  private failures = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private stream = '';
  icyTitle = '';

  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
    private readonly queue: QueueService,
    private readonly player: PlayerService,
    private readonly tokens: StreamTokens,
    private readonly iconsDir: string,
    private readonly version: string,
  ) {
    fs.mkdirSync(this.iconsDir, { recursive: true });
    this.seed();
    this.relay.onTitle = (title) => this.setIcy(title);
    this.player.attachRadio({
      onStreamError: () => this.noteStreamError(),
      onIcy: (title) => this.setIcy(title),
      onAdopt: () => {
        if (!this.stream) return;
        if (this.settings.get('output_mode') === 'bridge') this.player.bridgeRadio(this.listenPath('bridge'));
        else void this.player.playUrl(this.stream);
      },
    });
  }

  close(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.relay.stop();
  }

  private seed(): void {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM radio_sources').get() as { n: number };
    if (row.n > 0) return;
    const insert = this.db.prepare(
      `INSERT INTO radio_sources(name, type, config, enabled, is_builtin, created_at) VALUES (?, ?, ?, 1, 1, ?)`,
    );
    const now = Date.now();
    const run = this.db.transaction(() => {
      insert.run(
        'Radio Browser — Hrvatska',
        'radio_browser',
        JSON.stringify({ countrycode: 'HR', order: 'votes', limit: 500, hidebroken: true }),
        now,
      );
      insert.run(
        'Radio Browser — Top 500 world',
        'radio_browser',
        JSON.stringify({ order: 'votes', limit: 500, hidebroken: true }),
        now,
      );
      insert.run('My stations', 'manual', '{}', now);
    });
    run();
  }

  sources(): RadioSourceRow[] {
    return this.db.prepare('SELECT * FROM radio_sources ORDER BY id').all() as RadioSourceRow[];
  }

  addSource(name: string, type: string, config: Record<string, unknown>): RadioSourceRow {
    const result = this.db
      .prepare(
        `INSERT INTO radio_sources(name, type, config, enabled, is_builtin, created_at) VALUES (?, ?, ?, 1, 0, ?)`,
      )
      .run(name, type, JSON.stringify(config), Date.now());
    return this.source(Number(result.lastInsertRowid));
  }

  patchSource(id: number, patch: { name?: string; enabled?: boolean; config?: Record<string, unknown> }): RadioSourceRow {
    const current = this.source(id);
    this.db
      .prepare('UPDATE radio_sources SET name = ?, enabled = ?, config = ? WHERE id = ?')
      .run(
        patch.name ?? current.name,
        patch.enabled == null ? current.enabled : patch.enabled ? 1 : 0,
        JSON.stringify(patch.config ?? JSON.parse(current.config)),
        id,
      );
    return this.source(id);
  }

  deleteSource(id: number): void {
    const source = this.source(id);
    if (source.is_builtin) throw new HttpError(400, 'VALIDATION', 'Built-in sources can be disabled, not deleted');
    this.db.prepare('DELETE FROM radio_sources WHERE id = ?').run(id);
  }

  async refetch(id: number): Promise<RadioSourceRow> {
    const source = this.source(id);
    this.hub.broadcast({ type: 'radio.fetch.progress', sourceId: id, status: 'running' }, 'admin');
    if (source.type === 'manual') {
      this.db.prepare(`UPDATE radio_sources SET last_status = 'ok', last_fetched_at = ? WHERE id = ?`).run(Date.now(), id);
      return this.source(id);
    }
    try {
      const config = JSON.parse(source.config) as Record<string, unknown>;
      const countries =
        source.type === 'radio_browser' && typeof config.countrycode === 'string'
          ? this.settings.get('radio_countries')
          : [];
      const stations =
        countries.length > 0
          ? await this.fetchCountries(config, countries)
          : await fetchSource(source.type, config, {
              version: this.version,
              get: (url) => fetchCapped(url, this.version),
            });
      this.upsert(source.id, stations);
      this.db
        .prepare(
          `UPDATE radio_sources SET last_status = 'ok', last_error = NULL, last_fetched_at = ?, station_count = ? WHERE id = ?`,
        )
        .run(Date.now(), stations.length, id);
      this.hub.broadcast(
        { type: 'radio.fetch.progress', sourceId: id, status: 'ok', stationCount: stations.length },
        'admin',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Refetch failed';
      this.db
        .prepare(`UPDATE radio_sources SET last_status = 'error', last_error = ?, last_fetched_at = ? WHERE id = ?`)
        .run(message, Date.now(), id);
      this.hub.broadcast({ type: 'radio.fetch.progress', sourceId: id, status: 'error', error: message }, 'admin');
    }
    return this.source(id);
  }

  async maybeWeeklyRefetch(now = Date.now()): Promise<boolean> {
    const raw = this.settings.raw('radio_weekly_checked_at');
    const parsed = raw == null ? null : Number(raw);
    const lastCheckedAt = parsed != null && Number.isFinite(parsed) ? parsed : null;
    if (
      !weeklyRefetchDue({
        enabled: this.settings.get('radio_weekly_refetch'),
        lastCheckedAt,
        now,
      })
    ) {
      return false;
    }
    this.settings.setRaw('radio_weekly_checked_at', now);
    await this.refetchAll();
    return true;
  }

  async refetchAll(): Promise<void> {
    for (const source of this.sources()) {
      if (!source.enabled || source.type === 'manual') continue;
      await this.refetch(source.id);
    }
  }

  private async fetchCountries(config: Record<string, unknown>, countries: string[]): Promise<StationInput[]> {
    const merged = new Map<string, StationInput>();
    for (const code of countries) {
      const batch = await fetchSource(
        'radio_browser',
        { ...config, countrycode: code.toUpperCase() },
        { version: this.version, get: (url) => fetchCapped(url, this.version) },
      );
      for (const station of batch) merged.set(station.externalId, station);
    }
    return [...merged.values()];
  }

  private upsert(sourceId: number, stations: StationInput[]): void {
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT external_id FROM radio_stations WHERE source_id = ?')
      .all(sourceId) as { external_id: string }[];
    const seen = new Set(stations.map((station) => station.externalId));
    const insert = this.db.prepare(
      `INSERT INTO radio_stations(source_id, external_id, name, stream_url, url_resolved, homepage, favicon_url, codec, bitrate, is_hls, country, countrycode, language, tags, votes, last_check_ok, missing, last_fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    );
    const update = this.db.prepare(
      `UPDATE radio_stations SET name = ?, stream_url = ?, url_resolved = ?, homepage = ?, favicon_url = ?, codec = ?, bitrate = ?, is_hls = ?, country = ?, countrycode = ?, language = ?, tags = ?, votes = ?, last_check_ok = ?, missing = 0, last_fetched_at = ?
       WHERE source_id = ? AND external_id = ?`,
    );
    const hide = this.db.prepare('UPDATE radio_stations SET missing = 1 WHERE source_id = ? AND external_id = ?');
    const run = this.db.transaction(() => {
      for (const station of stations) {
        const known = existing.some((row) => row.external_id === station.externalId);
        if (known) {
          update.run(
            station.name,
            station.streamUrl,
            station.urlResolved ?? null,
            station.homepage ?? null,
            station.faviconUrl ?? null,
            station.codec ?? null,
            station.bitrate ?? null,
            station.hls ? 1 : 0,
            station.country ?? null,
            station.countrycode ?? null,
            station.language ?? null,
            station.tags ?? null,
            station.votes ?? null,
            station.lastCheckOk == null ? null : station.lastCheckOk ? 1 : 0,
            now,
            sourceId,
            station.externalId,
          );
        } else {
          insert.run(
            sourceId,
            station.externalId,
            station.name,
            station.streamUrl,
            station.urlResolved ?? null,
            station.homepage ?? null,
            station.faviconUrl ?? null,
            station.codec ?? null,
            station.bitrate ?? null,
            station.hls ? 1 : 0,
            station.country ?? null,
            station.countrycode ?? null,
            station.language ?? null,
            station.tags ?? null,
            station.votes ?? null,
            station.lastCheckOk == null ? null : station.lastCheckOk ? 1 : 0,
            now,
          );
        }
      }
      for (const row of existing) {
        if (!seen.has(row.external_id)) hide.run(sourceId, row.external_id);
      }
    });
    run();
  }

  search(query: {
    q?: string;
    country?: string;
    tag?: string;
    codec?: string;
    minBitrate?: number;
    sourceId?: number;
    favorites?: boolean;
    offset?: number;
    limit?: number;
  }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!query.favorites) where.push('s.missing = 0');
    const match = query.q ? toFtsQuery(query.q) : null;
    if (match) {
      where.push('s.id IN (SELECT rowid FROM radio_stations_fts WHERE radio_stations_fts MATCH ?)');
      params.push(match);
    }
    if (query.country) {
      where.push('s.countrycode = ?');
      params.push(query.country);
    }
    if (query.tag) {
      where.push('s.tags LIKE ?');
      params.push(`%${query.tag}%`);
    }
    if (query.codec) {
      where.push('lower(s.codec) = lower(?)');
      params.push(query.codec);
    }
    if (query.minBitrate) {
      where.push('s.bitrate >= ?');
      params.push(query.minBitrate);
    }
    if (query.sourceId) {
      where.push('s.source_id = ?');
      params.push(query.sourceId);
    }
    if (query.favorites) where.push('f.external_id IS NOT NULL');
    const limit = query.limit ?? 40;
    const offset = query.offset ?? 0;
    const rows = this.db
      .prepare(
        `SELECT s.*, CASE WHEN f.external_id IS NULL THEN 0 ELSE 1 END AS favorite
         FROM radio_stations s
         LEFT JOIN radio_favorites f ON f.source_id = s.source_id AND f.external_id = s.external_id
         WHERE ${where.join(' AND ')}
         ORDER BY s.votes DESC, s.name
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    return { stations: rows };
  }

  facets() {
    return {
      countries: this.db
        .prepare(
          `SELECT countrycode AS code, country, COUNT(*) AS n FROM radio_stations WHERE missing = 0 AND countrycode IS NOT NULL GROUP BY countrycode ORDER BY n DESC`,
        )
        .all(),
      codecs: this.db
        .prepare(
          `SELECT codec, COUNT(*) AS n FROM radio_stations WHERE missing = 0 AND codec IS NOT NULL GROUP BY codec ORDER BY n DESC`,
        )
        .all(),
    };
  }

  addManual(name: string, streamUrl: string, iconUrl?: string, tags?: string): { id: number } {
    if (!isHttpUrl(streamUrl)) throw new HttpError(400, 'VALIDATION', 'Station URL must be http or https');
    const source = this.db.prepare(`SELECT id FROM radio_sources WHERE type = 'manual' ORDER BY id LIMIT 1`).get() as
      | { id: number }
      | undefined;
    if (!source) throw new HttpError(500, 'INTERNAL', 'My stations is missing');
    const externalId = sha1(streamUrl);
    this.upsert(source.id, [{ externalId, name, streamUrl, faviconUrl: iconUrl, tags }]);
    return this.db
      .prepare('SELECT id FROM radio_stations WHERE source_id = ? AND external_id = ?')
      .get(source.id, externalId) as { id: number };
  }

  favorite(stationId: number, on: boolean): void {
    const station = this.station(stationId);
    if (on) {
      this.db
        .prepare(
          `INSERT INTO radio_favorites(source_id, external_id, added_at) VALUES (?, ?, ?)
           ON CONFLICT(source_id, external_id) DO NOTHING`,
        )
        .run(station.source_id, station.external_id, Date.now());
    } else {
      this.db
        .prepare('DELETE FROM radio_favorites WHERE source_id = ? AND external_id = ?')
        .run(station.source_id, station.external_id);
    }
  }

  async playFavourite(): Promise<boolean> {
    const row = this.db
      .prepare(
        `SELECT s.id FROM radio_stations s
         JOIN radio_favorites f ON f.source_id = s.source_id AND f.external_id = s.external_id
         ORDER BY f.added_at DESC LIMIT 1`,
      )
      .get() as { id: number } | undefined;
    if (!row) return false;
    await this.play(row.id);
    return true;
  }

  async play(stationId: number): Promise<void> {
    const station = this.station(stationId);
    const stream = station.url_resolved || station.stream_url;
    if (!isHttpUrl(stream)) throw new HttpError(400, 'VALIDATION', 'Station URL must be http or https');
    if (this.settings.get('player_mode') !== 'radio') {
      const playing = this.queue.current();
      if (playing) {
        this.queue.savePosition(playing.id, this.player.position());
        await this.player.pause();
      }
    }
    this.failures = 0;
    this.offline = false;
    this.stream = stream;
    this.icyTitle = '';
    this.settings.set('player_mode', 'radio');
    this.settings.set('current_station_id', stationId);
    this.db.prepare('INSERT INTO radio_history(station_id, started_at) VALUES (?, ?)').run(stationId, Date.now());
    this.relay.setSource(stream);
    this.hub.broadcast({ type: 'player.mode', mode: 'radio' });
    this.publishNow(station, 'playing');
    if (this.settings.get('output_mode') === 'bridge') {
      this.player.bridgeRadio(this.listenPath('bridge'));
    } else {
      await this.player.playUrl(stream);
    }
    const source = this.source(station.source_id);
    if (source.type === 'radio_browser') {
      const config = JSON.parse(source.config) as { baseUrl?: string };
      if (config.baseUrl) {
        void fetchCapped(`${config.baseUrl.replace(/\/$/, '')}/json/url/${station.external_id}`, this.version).catch(() => undefined);
      }
    }
  }

  async stop(): Promise<void> {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.relay.stop();
    this.settings.set('player_mode', 'queue');
    this.settings.set('current_station_id', null);
    this.db.prepare(`UPDATE radio_history SET ended_at = ? WHERE ended_at IS NULL`).run(Date.now());
    this.hub.broadcast({ type: 'player.mode', mode: 'queue' });
    this.publishNow(null, 'stopped');
    await this.player.resumeInterrupted();
  }

  now(userId: string) {
    const id = this.settings.get('current_station_id');
    const station = id ? this.db.prepare('SELECT * FROM radio_stations WHERE id = ?').get(id) as RadioStation | undefined : undefined;
    return {
      playerMode: this.settings.get('player_mode'),
      station: station
        ? { id: station.id, name: station.name, iconUrl: `/api/radio/icon/${station.id}` }
        : null,
      icyTitle: this.icyTitle || null,
      listenPath: this.listenPath(userId),
    };
  }

  listenPath(userId: string): string {
    const signed = this.tokens.sign(0, userId);
    return `/api/live/radio.mp3?st=${signed.token}`;
  }

  async icon(stationId: number): Promise<string | null> {
    const station = this.station(stationId);
    if (station.favicon_file && fs.existsSync(path.join(this.iconsDir, station.favicon_file))) {
      return path.join(this.iconsDir, station.favicon_file);
    }
    if (!station.favicon_url || !isHttpUrl(station.favicon_url)) return null;
    const fetched = await fetchPublicImage(station.favicon_url, this.version);
    if (!fetched) return null;
    const { bytes, type } = fetched;
    const ext = type.includes('png') ? 'png' : 'jpg';
    const file = `${stationId}.${ext}`;
    fs.writeFileSync(path.join(this.iconsDir, file), bytes);
    this.db.prepare('UPDATE radio_stations SET favicon_file = ? WHERE id = ?').run(file, stationId);
    return path.join(this.iconsDir, file);
  }

  setIcy(title: string): void {
    this.icyTitle = title;
    const id = this.settings.get('current_station_id');
    const station = id ? (this.db.prepare('SELECT * FROM radio_stations WHERE id = ?').get(id) as RadioStation | undefined) : undefined;
    if (station) this.publishNow(station, 'playing');
  }

  noteStreamError(): void {
    this.failures += 1;
    const delays = [2000, 5000, 10_000, 30_000];
    if (this.failures >= 5) {
      this.offline = true;
      this.hub.broadcast({
        type: 'notice',
        level: 'error',
        code: 'STATION_OFFLINE',
        message: 'The station is not responding',
      });
      return;
    }
    const delay = delays[this.failures - 1] ?? 30_000;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.stream) void this.player.playUrl(this.stream);
    }, delay);
    this.retryTimer.unref();
  }

  private publishNow(station: RadioStation | null, state: string): void {
    this.hub.broadcast({
      type: 'radio.nowPlaying',
      stationId: station?.id ?? null,
      name: station?.name ?? null,
      iconUrl: station ? `/api/radio/icon/${station.id}` : null,
      icyTitle: this.icyTitle || null,
      state,
    });
  }

  private source(id: number): RadioSourceRow {
    const row = this.db.prepare('SELECT * FROM radio_sources WHERE id = ?').get(id) as RadioSourceRow | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Source not found');
    return row;
  }

  private station(id: number): RadioStation {
    const row = this.db.prepare('SELECT * FROM radio_stations WHERE id = ?').get(id) as RadioStation | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Station not found');
    return row;
  }
}

interface RadioStation {
  id: number;
  source_id: number;
  external_id: string;
  name: string;
  stream_url: string;
  url_resolved: string | null;
  favicon_url: string | null;
  favicon_file: string | null;
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  if (host.startsWith('127.') || host.startsWith('0.') || host.startsWith('169.254.') || host === '0.0.0.0') return true;
  return isPrivateIPv4(host);
}

async function fetchPublicImage(start: string, version: string): Promise<{ bytes: Buffer; type: string } | null> {
  let current = start;
  for (let hop = 0; hop < 3; hop += 1) {
    let url: URL;
    try {
      url = new URL(current);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (isBlockedHost(url.hostname)) return null;
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { 'user-agent': `HrvatkoJukebox/${version}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return null;
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) return null;
    const type = response.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512 * 1024) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return { bytes: Buffer.concat(chunks), type };
  }
  return null;
}
