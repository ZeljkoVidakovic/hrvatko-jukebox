import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PlaybackView } from '@hrvatko-jukebox/shared';
import type { Logger } from '../logger.js';
import { planPrefetch, shouldAdvancePrefetched } from './gapless.js';
import type { LiveHub } from './hub.js';
import { loadfileCommand, playbackFailedMessage } from './loadfile.js';
import { MpvIpc, type MpvEvent } from './mpv-ipc.js';
import type { QueueService } from './queue.js';
import type { SettingsService } from './settings.js';

export class PlayerService {
  private mpv: MpvIpc | null = null;
  private queue: QueueService | null = null;
  private bridge: { take(itemId: number, startMs: number): void; playRadio?: (url: string) => void } | null = null;
  private radioHooks: { onStreamError: () => void; onIcy: (title: string) => void; onAdopt?: () => void } | null = null;
  private expectingStop = false;
  private fileLoaded = false;
  private currentItemId: number | null = null;
  private positionMs = 0;
  private durationMs: number | null = null;
  private paused = false;
  private started = false;
  private lastSaved = 0;
  private lastSeekAt = 0;
  private lastSeekTarget = 0;
  private tickTimer: NodeJS.Timeout | null = null;
  private previewing = false;
  private clientTimer: NodeJS.Timeout | null = null;
  private clockAnchor = 0;
  private clockPosition = 0;
  private respawnTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private recovering = false;
  private crashCount = 0;
  private backoffMs = 500;
  private playlistLength = 0;
  private prefetchedId: number | null = null;
  private autoplayBurst = 0;
  private lastError: string | null = null;
  private muted = false;
  lastLoadfile: Array<string | number> | null = null;
  lastReplaceLoadfile: Array<string | number> | null = null;
  mpvVersion: string | null = null;
  available = false;

  constructor(
    private readonly hub: LiveHub,
    private readonly settings: SettingsService,
    private readonly log: Logger,
    private readonly opts: {
      ipcPath: string;
      playerBin: string | null;
      mpvPath: string;
      logFile: string;
      disabled: boolean;
    },
  ) {}

  attachQueue(queue: QueueService): void {
    this.queue = queue;
  }

  attachBridge(bridge: { take(itemId: number, startMs: number): void; playRadio?: (url: string) => void }): void {
    this.bridge = bridge;
  }

  attachRadio(hooks: { onStreamError: () => void; onIcy: (title: string) => void; onAdopt?: () => void }): void {
    this.radioHooks = hooks;
  }

  position(): number {
    return this.positionMs;
  }

  bridgeRadio(url: string): void {
    this.bridge?.playRadio?.(url);
  }

  async playUrl(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) return;
    this.paused = false;
    this.prefetchedId = null;
    this.playlistLength = 0;
    if (!this.available || !this.mpv) return;
    this.expectingStop = this.fileLoaded;
    try {
      const command = loadfileCommand(url, 'replace');
      this.lastLoadfile = command;
      this.lastReplaceLoadfile = command;
      await this.mpv.command(command);
      this.fileLoaded = true;
    } catch (error) {
      this.log.warn('radio load failed', error);
      this.failPlayback(error);
      this.radioHooks?.onStreamError();
    }
  }

  async resumeInterrupted(): Promise<void> {
    const playing = this.queue?.current();
    if (playing) {
      this.currentItemId = playing.id;
      this.positionMs = playing.position_ms;
      this.lastSaved = Date.now();
      this.paused = false;
      await this.loadItem(playing.id, playing.position_ms);
      this.queue?.publish();
      this.broadcastTick();
      return;
    }
    const next = this.queue?.nextQueuedId();
    if (next) await this.playItem(next);
    else await this.idle();
  }

  async start(): Promise<void> {
    if (this.opts.disabled || this.started) return;
    this.started = true;
    this.stopped = false;
    fs.mkdirSync(path.dirname(this.opts.logFile), { recursive: true });
    await this.spawn();
    const playing = this.queue?.current();
    if (playing) {
      this.currentItemId = playing.id;
      this.positionMs = playing.position_ms;
      this.lastSaved = Date.now();
      await this.loadItem(playing.id, playing.position_ms);
    } else {
      await this.fillFromLibrary();
    }
    this.tickTimer = setInterval(() => this.broadcastTick(), 1000);
  }

  private scheduleRecover(): void {
    if (this.stopped || this.respawnTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(10_000, Math.max(500, this.backoffMs * 2));
    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = null;
      void this.recover();
    }, delay);
  }

  private async spawn(): Promise<void> {
    if (this.stopped) return;
    const previous = this.mpv;
    this.mpv = null;
    this.available = false;
    if (previous) await previous.stop();
    this.mpvVersion = probeMpvVersion(this.opts.playerBin || this.opts.mpvPath, this.log);
    const mpv = new MpvIpc(
      this.opts.ipcPath,
      this.log,
      this.opts.playerBin,
      this.opts.mpvPath,
      this.opts.logFile,
      this.muted ? 0 : this.settings.get('volume'),
    );
    const ok = await mpv.start();
    this.mpv = mpv;
    this.available = ok;
    mpv.events.addEventListener('message', (event) => {
      const detail = (event as CustomEvent<MpvEvent>).detail;
      void this.onMessage(detail);
    });
    mpv.events.addEventListener('exit', () => {
      this.available = false;
      if (this.mpv === mpv) this.scheduleRecover();
    });
    if (!ok) this.scheduleRecover();
  }

  private async recover(): Promise<void> {
    if (this.stopped || this.recovering) return;
    this.recovering = true;
    this.log.warn('player exited; restarting');
    try {
      const item = this.currentItemId;
      const position = this.positionMs;
      await this.spawn();
      if (!this.available || this.stopped) return;
      if (item == null) {
        this.backoffMs = 500;
        return;
      }
      const resumed = await this.loadItem(item, position, true);
      if (resumed) {
        this.crashCount = 0;
        this.backoffMs = 500;
        return;
      }
      this.crashCount += 1;
      if (this.crashCount > 4) {
        this.log.warn('giving up on a song after repeated player crashes', { item });
        this.queue?.markPlayed(item, false, 'error');
        this.currentItemId = null;
        this.crashCount = 0;
        this.backoffMs = 500;
        const next = this.queue?.nextQueuedId();
        if (next) await this.playItem(next);
        else await this.idle();
        return;
      }
      this.scheduleRecover();
    } finally {
      this.recovering = false;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.clientTimer) clearTimeout(this.clientTimer);
    if (this.respawnTimer) clearTimeout(this.respawnTimer);
    this.respawnTimer = null;
    await this.mpv?.stop();
    this.mpv = null;
    this.available = false;
  }

  pid(): number | null {
    return this.mpv?.pid ?? null;
  }

  view(): PlaybackView {
    let position = this.positionMs;
    if (this.settings.get('output_mode') === 'clients' && !this.paused && this.clockAnchor) {
      position = Math.min(this.durationMs ?? position, this.clockPosition + Date.now() - this.clockAnchor);
    }
    return {
      itemId: this.currentItemId,
      trackId: this.queue?.current()?.track_id ?? this.queue?.byId(this.currentItemId ?? -1)?.track_id ?? null,
      positionMs: Math.round(position),
      durationMs: this.durationMs,
      state: this.currentItemId == null ? 'idle' : this.paused ? 'paused' : 'playing',
      serverTimeMs: Date.now(),
      volume: this.settings.get('volume'),
      lastError: this.lastError,
      muted: this.muted,
    };
  }

  bridgeStarted(itemId: number): void {
    const row = this.queue?.startItem(itemId);
    if (!row) return;
    this.currentItemId = itemId;
    this.paused = false;
    this.positionMs = row.position_ms || this.positionMs;
    this.queue?.publish();
    this.broadcastTick();
  }

  async playItem(itemId: number): Promise<void> {
    this.prefetchedId = null;
    if (!itemId) {
      await this.idle();
      return;
    }
    if (this.settings.get('output_mode') === 'bridge') {
      const waiting = this.queue?.byId(itemId);
      if (!waiting) return;
      this.currentItemId = itemId;
      this.positionMs = waiting.position_ms || 0;
      this.bridge?.take(itemId, this.positionMs);
      return;
    }
    const row = this.queue?.startItem(itemId);
    if (!row) return;
    if (row.auto !== 1) this.autoplayBurst = 0;
    this.currentItemId = itemId;
    this.positionMs = row.position_ms || 0;
    this.paused = false;
    await this.loadItem(itemId, this.positionMs);
    this.queue?.publish();
    this.broadcastTick();
  }

  async idle(): Promise<void> {
    this.currentItemId = null;
    this.positionMs = 0;
    this.durationMs = null;
    this.paused = false;
    this.playlistLength = 0;
    this.prefetchedId = null;
    if (this.available) {
      try {
        this.expectingStop = true;
        await this.mpv?.command(['stop']);
      } catch {
        /* idle already */
      }
    }
    this.broadcastTick();
  }

  private async loadItem(itemId: number, startMs: number, resuming = false): Promise<boolean> {
    const row = this.queue?.byId(itemId);
    if (!row || !this.queue) return false;
    const resolved = this.queue.trackFile(itemId);
    if (!resolved || !fs.existsSync(resolved.file)) {
      if (resuming) return false;
      this.queue.markMissing(row.track_id);
      this.queue.markPlayed(itemId, false, 'error');
      this.currentItemId = null;
      this.fileLoaded = false;
      this.queue.publish();
      const next = this.queue.nextQueuedId();
      if (next) await this.playItem(next);
      else await this.idle();
      return false;
    }
    this.durationMs = resolved.durationMs;
    if (this.settings.get('output_mode') === 'clients') {
      this.fileLoaded = true;
      this.paused = false;
      this.armClientClock();
      return true;
    }
    if (!this.available || !this.mpv) return false;
    this.expectingStop = this.fileLoaded;
    try {
      const command = loadfileCommand(resolved.file, 'replace', startMs);
      this.lastLoadfile = command;
      this.lastReplaceLoadfile = command;
      await this.mpv.command(command);
      this.lastError = null;
      this.fileLoaded = true;
      this.playlistLength = 1;
      this.prefetchedId = null;
      await this.syncPrefetch();
      return true;
    } catch (error) {
      this.log.warn('loadfile failed', error);
      this.failPlayback(error);
      this.fileLoaded = false;
      if (resuming || !this.available) return false;
      this.queue.markPlayed(itemId, false, 'error');
      this.currentItemId = null;
      const next = this.queue.nextQueuedId();
      if (next) await this.playItem(next);
      else await this.idle();
      return false;
    }
  }

  async pause(): Promise<void> {
    this.captureClock();
    this.paused = true;
    if (this.clientTimer) clearTimeout(this.clientTimer);
    await this.mpv?.command(['set_property', 'pause', true]);
    this.broadcastTick();
  }

  async resume(): Promise<void> {
    if (this.currentItemId == null) {
      const next = this.queue?.nextQueuedId();
      if (next) await this.playItem(next);
      return;
    }
    this.paused = false;
    if (this.settings.get('output_mode') === 'clients') this.armClientClock();
    else await this.mpv?.command(['set_property', 'pause', false]);
    this.broadcastTick();
  }

  async adoptOutputMode(): Promise<void> {
    if (this.settings.get('player_mode') === 'radio') {
      this.radioHooks?.onAdopt?.();
      return;
    }
    if (this.settings.get('output_mode') === 'bridge') {
      if (this.clientTimer) clearTimeout(this.clientTimer);
      await this.mpv?.command(['set_property', 'pause', true]);
      if (this.currentItemId != null) this.bridge?.take(this.currentItemId, this.positionMs);
      return;
    }
    if (this.settings.get('output_mode') === 'clients') {
      this.captureClock();
      await this.mpv?.command(['set_property', 'pause', true]);
      if (this.currentItemId != null && !this.paused) this.armClientClock();
      return;
    }
    if (this.clientTimer) clearTimeout(this.clientTimer);
    if (this.currentItemId != null) await this.loadItem(this.currentItemId, this.positionMs);
  }

  private captureClock(): void {
    if (this.settings.get('output_mode') !== 'clients' || this.paused || !this.clockAnchor) return;
    this.positionMs = Math.min(this.durationMs ?? this.positionMs, this.clockPosition + Date.now() - this.clockAnchor);
  }

  private armClientClock(): void {
    if (this.clientTimer) clearTimeout(this.clientTimer);
    this.clockPosition = this.positionMs;
    this.clockAnchor = Date.now();
    const duration = this.durationMs ?? 1000;
    const remain = Math.max(30, duration - this.positionMs);
    this.clientTimer = setTimeout(() => {
      this.positionMs = duration;
      void this.onMessage({ event: 'end-file', reason: 'eof' });
    }, remain);
  }

  async next(): Promise<void> {
    if (this.currentItemId != null) this.queue?.markPlayed(this.currentItemId, false);
    this.prefetchedId = null;
    const next = this.queue?.nextQueuedId();
    if (next) await this.playItem(next);
    else if (!(await this.fillFromLibrary())) await this.idle();
    this.queue?.publish();
  }

  async previous(): Promise<void> {
    if (this.positionMs > 3000) {
      await this.seek(0);
      return;
    }
    const trackId = this.queue?.previousTrackId() ?? null;
    if (trackId == null) {
      if (this.currentItemId != null) await this.seek(0);
      return;
    }
    const itemId = this.queue?.preparePrevious(trackId);
    if (itemId) await this.playItem(itemId);
    this.queue?.publish();
  }

  async syncPrefetch(): Promise<void> {
    if (this.opts.disabled || !this.available || !this.mpv || !this.queue) return;
    if (this.settings.get('player_mode') === 'radio') return;
    if (this.settings.get('output_mode') !== 'host') return;
    if (this.currentItemId == null) return;
    const actions = planPrefetch({
      playlistLength: this.playlistLength,
      prefetchedId: this.prefetchedId,
      nextId: this.queue.nextQueuedId(),
    });
    for (const action of actions) {
      if (action.op === 'drop-prefetch') {
        try {
          await this.mpv.command(['playlist-remove', 1]);
        } catch (error) {
          this.log.warn('playlist-remove failed', error);
        }
        this.prefetchedId = null;
        this.playlistLength = Math.max(1, this.playlistLength - 1);
      } else if (action.op === 'append' && this.playlistLength < 2) {
        const resolved = this.queue.trackFile(action.itemId);
        if (!resolved || !fs.existsSync(resolved.file)) continue;
        try {
          const command = loadfileCommand(resolved.file, 'append');
          this.lastLoadfile = command;
          await this.mpv.command(command);
          this.prefetchedId = action.itemId;
          this.playlistLength += 1;
        } catch (error) {
          this.log.warn('prefetch append failed', error);
        }
      }
    }
  }

  private async fillFromLibrary(): Promise<boolean> {
    if (this.autoplayBurst >= 3) return false;
    const id = this.queue?.maybeAutoplay() ?? null;
    if (!id) return false;
    this.autoplayBurst += 1;
    await this.playItem(id);
    return true;
  }

  async seek(positionMs: number): Promise<void> {
    const duration = this.durationMs ?? positionMs;
    const next = Math.max(0, Math.min(duration, positionMs));
    this.positionMs = next;
    this.lastSaved = Date.now();
    this.lastSeekAt = Date.now();
    this.lastSeekTarget = next;
    if (this.currentItemId != null) this.queue?.savePosition(this.currentItemId, next);
    if (this.available) await this.mpv?.command(['seek', next / 1000, 'absolute']);
    this.broadcastTick();
  }

  async seekBy(deltaMs: number): Promise<void> {
    await this.seek(this.positionMs + deltaMs);
  }

  async preview(file: string): Promise<void> {
    if (!this.available || !this.mpv) return;
    this.previewing = true;
    this.expectingStop = this.fileLoaded;
    const command = loadfileCommand(file, 'replace');
    this.lastLoadfile = command;
    await this.mpv.command(command);
  }

  async property(name: string): Promise<unknown> {
    if (!this.available || !this.mpv) return null;
    return this.mpv.command(['get_property', name]);
  }

  async setProperty(name: string, value: unknown): Promise<void> {
    if (!this.available || !this.mpv) return;
    await this.mpv.command(['set_property', name, value]);
  }

  async recycle(): Promise<void> {
    const item = this.currentItemId;
    const position = this.positionMs;
    await this.mpv?.stop();
    this.mpv = null;
    this.available = false;
    await this.spawn();
    if (item != null) await this.loadItem(item, position);
  }

  async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, volume));
    this.settings.set('volume', clamped);
    if (this.available && !this.muted) await this.mpv?.command(['set_property', 'volume', clamped]);
    this.broadcastTick();
  }

  async setMuted(muted: boolean): Promise<void> {
    this.muted = muted;
    if (this.available) {
      await this.mpv?.command(['set_property', 'volume', muted ? 0 : this.settings.get('volume')]);
    }
    this.broadcastTick();
  }

  private failPlayback(error: unknown): void {
    this.lastError = playbackFailedMessage(error);
    this.hub.broadcast({
      type: 'notice',
      level: 'error',
      code: 'PLAYBACK_FAILED',
      message: this.lastError,
    });
    this.broadcastTick();
  }

  private async onMessage(message: MpvEvent): Promise<void> {
    if (message.event === 'end-file') {
      if (this.settings.get('player_mode') === 'radio') {
        if (message.reason === 'error') this.radioHooks?.onStreamError();
        return;
      }
      if (this.previewing && message.reason !== 'stop') {
        this.previewing = false;
        if (this.currentItemId != null) await this.loadItem(this.currentItemId, this.positionMs);
        return;
      }
      if (message.reason === 'stop' && this.expectingStop) {
        this.expectingStop = false;
        return;
      }
      if (message.reason === 'quit') return;
      if (message.reason === 'error' && !this.available) {
        this.scheduleRecover();
        return;
      }
      const itemId = this.currentItemId;
      if (itemId == null || !this.queue) return;
      if (
        shouldAdvancePrefetched(this.prefetchedId, message.reason ?? '') &&
        this.available &&
        this.mpv &&
        this.settings.get('output_mode') === 'host'
      ) {
        const started = this.prefetchedId;
        const resolved = started == null ? null : this.queue.trackFile(started);
        if (started != null && resolved && fs.existsSync(resolved.file)) {
          this.prefetchedId = null;
          this.queue.markPlayed(itemId, true);
          const row = this.queue.startItem(started);
          this.currentItemId = started;
          this.positionMs = row?.position_ms ?? 0;
          this.durationMs = resolved.durationMs ?? this.durationMs;
          if (row && row.auto !== 1) this.autoplayBurst = 0;
          this.fileLoaded = true;
          try {
            await this.mpv.command(['playlist-remove', 0]);
          } catch (error) {
            this.log.warn('playlist-remove failed', error);
          }
          this.playlistLength = 1;
          await this.syncPrefetch();
          this.queue.publish();
          this.broadcastTick();
          return;
        }
        // The next file was appended, then disappeared. Drop it and let the
        // normal end-of-file path mark it missing when it tries to start.
        this.prefetchedId = null;
        if (this.playlistLength > 1) {
          try {
            await this.mpv.command(['playlist-remove', 1]);
          } catch (error) {
            this.log.warn('playlist-remove failed', error);
          }
          this.playlistLength = 1;
        }
      }
      const completed = message.reason === 'eof';
      this.fileLoaded = false;
      this.playlistLength = 0;
      this.prefetchedId = null;
      this.queue.markPlayed(itemId, completed);
      this.currentItemId = null;
      const next = this.queue.nextQueuedId();
      if (next) await this.playItem(next);
      else if (await this.fillFromLibrary()) {
        this.queue.publish();
      } else {
        await this.idle();
        this.queue.publish();
      }
      return;
    }
    if (message.event === 'property-change' && message.name === 'time-pos' && typeof message.data === 'number') {
      const next = message.data * 1000;
      // Ignore stale IPC time-pos after a seek. Windows mpv can keep reporting
      // the old position for a few seconds after seek/previous.
      if (Date.now() - this.lastSeekAt < 4000 && Math.abs(next - this.lastSeekTarget) > 1200) return;
      if (Math.abs(next - this.positionMs) > 1000 && Date.now() - this.lastSaved < 2500) return;
      this.positionMs = next;
      const now = Date.now();
      if (this.currentItemId != null && now - this.lastSaved > 5000) {
        this.lastSaved = now;
        this.queue?.savePosition(this.currentItemId, this.positionMs);
      }
    }
    if (message.event === 'property-change' && message.name === 'duration' && typeof message.data === 'number') {
      this.durationMs = Math.round(message.data * 1000);
    }
    if (message.event === 'property-change' && message.name === 'pause') {
      this.paused = Boolean(message.data);
    }
    if (message.event === 'property-change' && message.name === 'metadata' && message.data && typeof message.data === 'object') {
      const data = message.data as Record<string, unknown>;
      const title = data['icy-title'] || data['icy-name'];
      if (typeof title === 'string' && title) this.radioHooks?.onIcy(title);
    }
  }

  private broadcastTick(): void {
    this.hub.broadcast({ type: 'playback.tick', ...this.view() });
  }
}

export function probeMpvVersion(bin: string, log?: Logger): string | null {
  try {
    const result = execFileSync(bin.endsWith('.ts') ? process.execPath : bin, bin.endsWith('.ts') ? ['--import', 'tsx', bin, '--version'] : ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const line = result.trim().split('\n')[0] ?? '';
    if (line) log?.info(`mpv ${line}`);
    return line || null;
  } catch (error) {
    log?.warn('mpv --version failed', error);
    return null;
  }
}
