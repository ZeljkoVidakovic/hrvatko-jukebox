import type { PlaybackView, QueueItemView, QuotaView } from '@hrvatko-jukebox/shared';
import { create } from 'zustand';
import { adminToken, api, apiBase, userToken } from '../api';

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
  connect: () => void;
  reconnect: () => void;
  add: (trackId: number) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  volume: (value: number) => Promise<void>;
}

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;

export const useJukebox = create<JukeboxState>((set, get) => ({
  rev: 0,
  items: [],
  nowPlaying: null,
  playback: null,
  connected: false,
  isAdmin: Boolean(adminToken()),
  quota: null,
  radioMode: 'queue',
  radioName: null,
  radioIcy: null,
  connect: () => {
    if (socket && socket.readyState <= 1) return;
    const base = apiBase();
    const target = base ? new URL(base) : new URL(location.href);
    const proto = target.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${proto}://${target.host}/ws`);
    socket.onopen = () => {
      set({ connected: true, isAdmin: Boolean(adminToken()) });
      socket?.send(
        JSON.stringify({ type: 'auth', userToken: userToken(), adminToken: adminToken() }),
      );
    };
    socket.onclose = () => {
      set({ connected: false });
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(() => get().connect(), 800);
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
}));
