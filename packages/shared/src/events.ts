export type PartyMode = 'personal' | 'party';
export type QueueMode = 'fifo' | 'fair';
export type OutputMode = 'host' | 'bridge' | 'clients';
export type PlayerMode = 'queue' | 'radio';
export type ItemStatus = 'queued' | 'playing' | 'played' | 'skipped' | 'removed';
export type DeviceKind = 'bluetooth' | 'aux' | 'hdmi' | 'usb' | 'unknown';

export interface HelloResponse {
  hostId: string;
  name: string;
  version: string;
  partyMode: PartyMode;
  joinLocked: boolean;
  setupRequired: boolean;
}

export interface TrackSummary {
  id: number;
  title: string;
  artist: string;
  album: string;
  durationMs: number | null;
  artHash: string | null;
  rootId: number;
  relDir: string;
  relPath: string;
  codec: string | null;
  browserPlayable: boolean;
}

export interface QueueItemView {
  id: number;
  track: TrackSummary;
  addedBy: { id: string | null; nickname: string | null };
  addedByAdmin: boolean;
  auto: boolean;
  status: ItemStatus;
  sortKey: number;
}

export interface PlaybackView {
  itemId: number | null;
  trackId: number | null;
  positionMs: number;
  durationMs: number | null;
  state: 'playing' | 'paused' | 'idle';
  serverTimeMs: number;
  volume: number;
}

export interface QuotaView {
  limit: number | null;
  used: number;
  remaining: number | null;
}

export type ClientMessage = { type: 'auth'; userToken?: string; adminToken?: string };

export type ServerMessage =
  | { type: 'ready'; rev: number }
  | {
      type: 'state.snapshot';
      rev: number;
      queue: { rev: number; nowPlaying: QueueItemView | null; items: QueueItemView[] };
      playback: PlaybackView;
      settingsPublic: Record<string, unknown>;
      quota: QuotaView | null;
    }
  | { type: 'queue.updated'; rev: number; items: QueueItemView[]; nowPlaying: QueueItemView | null }
  | ({ type: 'playback.tick' } & PlaybackView)
  | { type: 'settings.updated'; settingsPublic: Record<string, unknown> }
  | { type: 'quota.updated'; quota: QuotaView }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; code: string; message: string }
  | { type: 'library.scan.progress'; rootId: number; scanned: number; total: number | null }
  | { type: 'library.updated'; rootId: number; dir: string }
  | { type: 'host.addressChanged'; url: string }
  | { type: 'player.mode'; mode: PlayerMode }
  | {
      type: 'radio.nowPlaying';
      stationId: number | null;
      name: string | null;
      iconUrl: string | null;
      icyTitle: string | null;
      state: string;
    }
  | {
      type: 'radio.fetch.progress';
      sourceId: number;
      status: string;
      stationCount?: number;
      error?: string;
    }
  | {
      type: 'outputs.updated';
      mode: OutputMode;
      current: { name: string; description: string } | null;
      devices: { name: string; description: string; kind: DeviceKind; handsFree: boolean }[];
    }
  | { type: 'users.updated' }
  | {
      type: 'bridge.status';
      status: 'none' | 'active' | 'unreachable';
      deviceName: string | null;
      platform: string | null;
      lastSeen: number | null;
    };
