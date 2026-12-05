import type { DB } from '../db/index.js';

export interface Settings {
  party_mode: 'personal' | 'party';
  per_user_limit: number | null;
  allow_guest_uploads: boolean;
  max_upload_mb: number;
  max_uploads_per_user: number | null;
  guest_upload_quota_mb: number;
  allow_duplicates: boolean;
  replay_cooldown_min: number;
  queue_mode: 'fifo' | 'fair';
  output_device_name: string;
  output_device_desc: string;
  output_mode: 'host' | 'bridge' | 'clients';
  volume: number;
  on_bridge_lost: 'pause' | 'host';
  bridge_lost_timeout_s: number;
  bridge_resume_window_min: number;
  player_mode: 'queue' | 'radio';
  current_station_id: number | null;
  radio_auto_return: 'off' | 'queue_len';
  radio_auto_return_n: number;
  autoplay_when_empty: 'off' | 'shuffle_library';
  join_locked: boolean;
  listen_port: number;
  admin_lan_access: boolean;
  output_on_loss: 'wait' | 'default';
  guests_can_change_volume: boolean;
  radio_weekly_refetch: boolean;
  https_enabled: boolean;
  chosen_lan_ip: string | null;
  playback_position_ms: number;
}

export const SETTING_DEFAULTS: Settings = {
  party_mode: 'personal',
  per_user_limit: null,
  allow_guest_uploads: true,
  max_upload_mb: 100,
  max_uploads_per_user: 50,
  guest_upload_quota_mb: 1000,
  allow_duplicates: false,
  replay_cooldown_min: 0,
  queue_mode: 'fifo',
  output_device_name: 'auto',
  output_device_desc: 'Autoselect device',
  output_mode: 'host',
  volume: 80,
  on_bridge_lost: 'pause',
  bridge_lost_timeout_s: 60,
  bridge_resume_window_min: 10,
  player_mode: 'queue',
  current_station_id: null,
  radio_auto_return: 'off',
  radio_auto_return_n: 1,
  autoplay_when_empty: 'off',
  join_locked: false,
  listen_port: 8787,
  admin_lan_access: true,
  output_on_loss: 'wait',
  guests_can_change_volume: false,
  radio_weekly_refetch: false,
  https_enabled: false,
  chosen_lan_ip: null,
  playback_position_ms: 0,
};

export type SettingKey = keyof Settings;

export class SettingsService {
  constructor(private readonly db: DB) {}

  get<K extends SettingKey>(key: K): Settings[K] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return SETTING_DEFAULTS[key];
    return JSON.parse(row.value) as Settings[K];
  }

  set(key: SettingKey, value: Settings[SettingKey]): void {
    this.db
      .prepare(
        `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), Date.now());
  }

  raw(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return null;
    return JSON.parse(row.value) as string;
  }

  setRaw(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), Date.now());
  }

  ensureHostId(existing?: string | null): string {
    const current = this.raw('host_id');
    if (current) return current;
    const hostId = existing || crypto.randomUUID();
    this.setRaw('host_id', hostId);
    return hostId;
  }
}
