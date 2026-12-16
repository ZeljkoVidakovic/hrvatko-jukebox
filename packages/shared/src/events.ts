export type PartyMode = 'personal' | 'party' | 'bar';
export type QueueMode = 'fifo' | 'fair';
export type OutputMode = 'host' | 'bridge' | 'clients';
export type PlayerMode = 'queue' | 'radio';
export type ItemStatus = 'queued' | 'playing' | 'played' | 'skipped' | 'removed';
export type DeviceKind = 'bluetooth' | 'aux' | 'hdmi' | 'usb' | 'unknown';

export type UiTheme = 'amber' | 'ocean' | 'forest' | 'light';

export interface HelloResponse {
  hostId: string;
  name: string;
  version: string;
  partyMode: PartyMode;
  joinLocked: boolean;
  setupRequired: boolean;
  guestsCanQueue?: boolean;
  tokensEnabled?: boolean;
  onHost?: boolean;
  requireQrToJoin?: boolean;
  trustThisPc?: boolean;
  hasExistingData?: boolean;
  theme?: UiTheme;
  listenPort?: number;
  pcUrl?: string;
  mdnsUrl?: string;
  adminUsername?: string;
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
  paidToken?: boolean;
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
  lastError?: string | null;
  muted?: boolean;
}

export interface QuotaView {
  limit: number | null;
  used: number;
  remaining: number | null;
}

export type ClientMessage = {
  type: 'auth';
  userToken?: string;
  adminToken?: string;
  staffToken?: string;
  role?: 'tv';
  tvId?: string;
  name?: string;
};

export type ServerMessage =
  | { type: 'ready'; rev: number }
  | {
      type: 'state.snapshot';
      rev: number;
      queue: { rev: number; nowPlaying: QueueItemView | null; items: QueueItemView[] };
      playback: PlaybackView;
      settingsPublic: {
        partyMode?: PartyMode;
        joinLocked?: boolean;
        skipEnabled?: boolean;
        skipPriceMinor?: number;
        guestsCanQueue?: boolean;
        tokensEnabled?: boolean;
      } & Record<string, unknown>;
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
    }
  | { type: 'membership.updated'; status: string; reason?: string }
  | { type: 'approvals.updated'; eventJoinPending?: number; tokenPending?: number; tableJoinPending?: number }
  | { type: 'members.updated' }
  | {
      type: 'event.updated';
      id: string;
      name: string | null;
      mode: string;
      modules: Record<string, boolean>;
      lifecycle: string;
    }
  | { type: 'venue.updated' }
  | { type: 'tokens.updated'; balance: number; freeSlots: { limit: number | null; used: number } }
  | { type: 'token.purchase.updated'; id: number; status: string }
  | { type: 'tab.updated'; tabId: number; balanceMinor: number; status: string }
  | { type: 'menu.updated'; rev: number }
  | { type: 'table.updated'; tableSessionId: number }
  | { type: 'table.members.updated'; tableSessionId: number }
  | { type: 'table.closed'; tableSessionId: number }
  | { type: 'order.created'; orderId: number; tableSessionId: number | null }
  | { type: 'order.updated'; orderId: number; status: string; tableSessionId: number | null }
  | {
      type: 'notification.created';
      id: number;
      notificationType: string;
      severity: string;
      tableSessionId: number | null;
    }
  | { type: 'notification.resolved'; id: number }
  | { type: 'notification.escalated'; id: number; notificationType: string }
  | { type: 'floor.layout.updated'; planId: number; rev: number }
  | {
      type: 'floor.table.patch';
      tableId: number;
      state: string;
      openOrders: number;
      newOrders: number;
      tabValueMinor: number;
      bubbles: string[];
    }
  | { type: 'thread.updated'; threadId: number }
  | { type: 'message.created'; threadId: number; messageId: number; userId: string }
  | { type: 'announcement.updated' }
  | { type: 'sponsors.updated'; rev: number }
  | { type: 'tv.hello'; id: string; name: string | null; code: string; screen: string }
  | { type: 'tv.screen'; screen: string }
  | { type: 'tv.announce'; text: string; until: number; image?: string | null }
  | { type: 'tv.names'; names: string[] }
  | { type: 'user.renamed'; nickname: string }
  | {
      type: 'import.progress';
      jobId: string;
      status: string;
      found: number;
      downloaded: number;
      skipped: number;
      failed: number;
      folder: string;
      summary?: string | null;
      error?: string | null;
    };
