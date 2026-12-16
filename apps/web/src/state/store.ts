import type { PartyMode, PlaybackView, QueueItemView, QuotaView, UiTheme } from '@hrvatko-jukebox/shared';
import { create } from 'zustand';
import { adminToken, api, apiBase, onAdminSurface, userToken } from '../api';
import { applyTheme } from '../brand';

interface JukeboxState {
  rev: number;
  items: QueueItemView[];
  nowPlaying: QueueItemView | null;
  playback: PlaybackView | null;
  connected: boolean;
  isAdmin: boolean;
  quota: QuotaView | null;
  radioMode: 'queue' | 'radio';
  radioName: string | null;
  radioIcy: string | null;
  skipPriceMinor: number;
  partyMode: PartyMode;
  guestsCanQueue: boolean;
  tokensEnabled: boolean;
  connect: () => void;
  reconnect: () => void;
  add: (trackId: number) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  volume: (value: number) => Promise<void>;
  mute: (muted: boolean) => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  nudge: (deltaMs: number) => Promise<void>;
}

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempt = 0;

export const useJukebox = create<JukeboxState>((set, get) => ({
  rev: 0,
  items: [],
  nowPlaying: null,
  playback: null,
  connected: false,
  isAdmin: Boolean(adminToken()) && onAdminSurface(),
  quota: null,
  radioMode: 'queue',
  radioName: null,
  radioIcy: null,
  skipPriceMinor: 0,
  partyMode: 'party',
  guestsCanQueue: true,
  tokensEnabled: false,
  connect: () => {
    if (socket && socket.readyState <= 1) return;
    const base = apiBase();
    const target = base ? new URL(base) : new URL(location.href);
    const proto = target.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${proto}://${target.host}/ws`);
    socket.onopen = () => {
      reconnectAttempt = 0;
      const admin = onAdminSurface() ? adminToken() : null;
      set({ connected: true, isAdmin: Boolean(admin) });
      socket?.send(
        JSON.stringify({ type: 'auth', userToken: userToken(), adminToken: admin }),
      );
    };
    socket.onclose = (event) => {
      set({ connected: false });
      socket = null;
      if (event.code === 4001) return;
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      const delay = Math.min(15_000, 800 * 2 ** reconnectAttempt);
      reconnectAttempt += 1;
      reconnectTimer = window.setTimeout(() => get().connect(), delay);
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as {
        type: string;
        rev?: number;
        items?: QueueItemView[];
        nowPlaying?: QueueItemView | null;
        queue?: { rev: number; items: QueueItemView[]; nowPlaying: QueueItemView | null };
        playback?: PlaybackView;
        quota?: QuotaView | null;
        settingsPublic?: {
          skipEnabled?: boolean;
          skipPriceMinor?: number;
          partyMode?: PartyMode;
          guestsCanQueue?: boolean;
          tokensEnabled?: boolean;
          theme?: UiTheme;
        };
        mode?: 'queue' | 'radio';
        name?: string | null;
        icyTitle?: string | null;
        state?: string;
      };
      if (message.type === 'state.snapshot' && message.queue) {
        set({
          rev: message.queue.rev,
          items: message.queue.items,
          nowPlaying: message.queue.nowPlaying,
          playback: message.playback ?? get().playback,
        });
      }
      if (message.type === 'queue.updated') {
        set({ rev: message.rev ?? get().rev, items: message.items ?? [], nowPlaying: message.nowPlaying ?? null });
      }
      if (message.type === 'playback.tick') {
        set({ playback: message as unknown as PlaybackView });
      }
      if (message.type === 'quota.updated' && message.quota) set({ quota: message.quota });
      if (message.type === 'player.mode' && message.mode) set({ radioMode: message.mode });
      if (message.type === 'radio.nowPlaying') {
        set({
          radioMode: message.state === 'stopped' ? 'queue' : 'radio',
          radioName: message.name ?? null,
          radioIcy: message.icyTitle ?? null,
        });
      }
      if (message.type === 'state.snapshot' && message.quota) set({ quota: message.quota });
      if (message.settingsPublic?.skipEnabled) set({ skipPriceMinor: message.settingsPublic.skipPriceMinor ?? 0 });
      if (message.settingsPublic && message.settingsPublic.skipEnabled === false) set({ skipPriceMinor: 0 });
      if (message.settingsPublic?.partyMode) set({ partyMode: message.settingsPublic.partyMode });
      if (message.settingsPublic && message.settingsPublic.guestsCanQueue != null) {
        set({ guestsCanQueue: message.settingsPublic.guestsCanQueue });
      }
      if (message.settingsPublic && message.settingsPublic.tokensEnabled != null) {
        set({ tokensEnabled: message.settingsPublic.tokensEnabled });
      }
      if (message.settingsPublic?.theme) applyTheme(message.settingsPublic.theme);
    };
  },
  reconnect: () => {
    if (socket) {
      socket.onclose = null;
      socket.close();
      socket = null;
    }
    get().connect();
  },
  add: async (trackId) => {
    await api('/api/queue', { method: 'POST', body: JSON.stringify({ trackId }) });
  },
  pause: async () => {
    await api('/api/admin/player/pause', { method: 'POST', body: '{}' });
  },
  resume: async () => {
    await api('/api/admin/player/play', { method: 'POST', body: '{}' });
  },
  next: async () => {
    await api('/api/admin/player/next', { method: 'POST', body: '{}' });
  },
  previous: async () => {
    await api('/api/admin/player/previous', { method: 'POST', body: '{}' });
  },
  volume: async (value) => {
    await api('/api/admin/player/volume', { method: 'POST', body: JSON.stringify({ volume: value }) });
  },
  mute: async (muted) => {
    await api('/api/admin/player/mute', { method: 'POST', body: JSON.stringify({ muted }) });
  },
  seek: async (positionMs) => {
    await api('/api/admin/player/seek', { method: 'POST', body: JSON.stringify({ positionMs }) });
  },
  nudge: async (deltaMs) => {
    await api('/api/admin/player/nudge', { method: 'POST', body: JSON.stringify({ deltaMs }) });
  },
}));
