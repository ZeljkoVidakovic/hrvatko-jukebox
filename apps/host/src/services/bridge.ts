import type { WebSocket } from 'ws';
import { HttpError } from '../http/errors.js';
import { newSecret, sha256 } from '../util/hash.js';
import type { LiveHub } from './hub.js';
import type { NetService } from './net.js';
import type { PlayerService } from './player.js';
import type { QueueService } from './queue.js';
import type { SettingsService } from './settings.js';
import type { StreamTokens } from './stream-token.js';

export type BridgeStatus = 'none' | 'active' | 'unreachable';

interface BridgeHello {
  type: 'hello';
  deviceName?: string;
  platform?: 'android-native' | 'browser';
  capabilities?: { codecs?: string[] };
  buffered?: BridgeEvent[];
}

type BridgeEvent =
  | { type: 'state'; itemId?: number; positionMs?: number; state?: string; bufferedMs?: number; atMs?: number }
  | { type: 'started'; itemId: number; atMs?: number }
  | { type: 'ended'; itemId: number; atMs?: number }
  | { type: 'error'; itemId?: number; code?: string }
  | { type: 'localPause' }
  | { type: 'localResume' }
  | BridgeHello;

export class BridgeService {
  status: BridgeStatus = 'none';
  deviceName = '';
  platform = '';
  lastSeen = 0;
  private tokenHash = '';
  private socket: WebSocket | null = null;
  private codecs = new Set<string>(['mp3', 'aac', 'flac', 'ogg', 'opus', 'wav']);
  private unreachableSince = 0;
  private lostApplied = false;

  constructor(
    private readonly queue: QueueService,
    private readonly player: PlayerService,
    private readonly settings: SettingsService,
    private readonly tokens: StreamTokens,
    private readonly net: NetService,
    private readonly hub: LiveHub,
    private readonly port: number,
  ) {}

  claim(deviceName: string, force: boolean, platform: 'android-native' | 'browser' = 'browser'): { bridgeToken: string } {
    if (this.tokenHash && !force) {
      throw new HttpError(409, 'BRIDGE_ACTIVE', `Move output from ${this.deviceName || 'the current speaker'}?`, {
        deviceName: this.deviceName,
      });
    }
    if (this.socket) this.send({ type: 'revoked' });
    const secret = newSecret();
    this.tokenHash = secret.hash;
    this.deviceName = deviceName;
    this.platform = platform;
    this.status = 'none';
    this.socket = null;
    this.lostApplied = false;
    this.settings.set('output_mode', 'bridge');
    return { bridgeToken: secret.token };
  }

  release(): void {
    this.send({ type: 'stop' });
    this.socket = null;
    this.tokenHash = '';
    this.status = 'none';
    this.settings.set('output_mode', 'host');
  }

  view() {
    return {
      status: this.status,
      deviceName: this.deviceName,
      platform: this.platform,
      lastSeen: this.lastSeen,
    };
  }

  detach(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.status = 'unreachable';
    this.unreachableSince = Date.now();
    this.publish();
  }

  accept(token: string | undefined, socket: WebSocket): boolean {
    if (!token || sha256(token) !== this.tokenHash) return false;
    this.socket = socket;
    this.status = 'active';
    this.lastSeen = Date.now();
    this.lostApplied = false;
    this.publish();
    return true;
  }

  playRadio(url: string): void {
    this.send({ type: 'radio', url, meta: {} });
  }

  take(itemId: number, startMs: number): void {
    const file = this.queue.trackFile(itemId);
    if (!file) return;
    const next = this.queue.nextQueuedId();
    this.send({
      type: 'load',
      itemId,
      url: this.trackUrl(file.trackId, file.file),
      startMs,
      meta: { trackId: file.trackId },
    });
    if (next && next !== itemId) {
      const following = this.queue.trackFile(next);
      if (following) {
        this.send({
          type: 'prefetch',
          itemId: next,
          url: this.trackUrl(following.trackId, following.file),
          meta: { trackId: following.trackId },
        });
      }
    }
  }

  handle(message: BridgeEvent): void {
    if (message.type === 'hello') {
      this.deviceName = message.deviceName || this.deviceName;
      this.platform = message.platform || this.platform;
      this.codecs = new Set((message.capabilities?.codecs ?? []).map((codec) => codec.toLowerCase()));
      this.status = 'active';
      this.lastSeen = Date.now();
      for (const event of message.buffered ?? []) this.handle(event);
      this.publish();
      return;
    }
    if (message.type === 'state') {
      this.lastSeen = message.atMs ?? Date.now();
      if (this.status === 'unreachable') {
        this.status = 'active';
        this.lostApplied = false;
        this.publish();
      }
      if (message.itemId && message.positionMs != null) this.queue.savePosition(message.itemId, message.positionMs);
      return;
    }
    if (message.type === 'started') {
      this.player.bridgeStarted(message.itemId);
      return;
    }
    if (message.type === 'ended') {
      this.queue.markPlayed(message.itemId, true);
      const next = this.queue.nextQueuedId();
      if (next) void this.player.playItem(next);
      else void this.player.idle();
      this.queue.publish();
      return;
    }
    if (message.type === 'error') {
      if (message.itemId) this.queue.markPlayed(message.itemId, false);
      const next = this.queue.nextQueuedId();
      if (next) void this.player.playItem(next);
      this.queue.publish();
      return;
    }
    if (message.type === 'localPause') void this.player.pause();
    if (message.type === 'localResume') void this.player.resume();
  }

  sweep(now = Date.now()): void {
    if (this.status === 'active' && this.lastSeen && now - this.lastSeen > 15_000) {
      this.status = 'unreachable';
      this.unreachableSince = now;
      this.publish();
    }
    if (this.status !== 'unreachable' || this.lostApplied) return;
    const limit = this.settings.get('bridge_lost_timeout_s') * 1000;
    if (now - this.unreachableSince < limit) return;
    this.lostApplied = true;
    if (this.settings.get('on_bridge_lost') === 'host') {
      this.settings.set('output_mode', 'host');
      void this.player.adoptOutputMode();
    } else {
      void this.player.pause();
    }
    this.publish();
  }

  private trackUrl(trackId: number, file: string): string {
    const ext = file.split('.').pop()?.toLowerCase() ?? '';
    const native = this.codecs.has(ext) || ['mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'wav'].includes(ext);
    const signed = this.tokens.sign(trackId, 'bridge');
    const transcode = native ? '' : '&transcode=1';
    return `http://${this.net.chosenIp()}:${this.port}/api/stream/${trackId}?st=${signed.token}${transcode}`;
  }

  private send(message: unknown): void {
    if (this.socket && this.socket.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  private publish(): void {
    this.hub.broadcast({ type: 'bridge.status', ...this.view() }, 'admin');
  }
}
