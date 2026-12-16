import type { DB } from '../db/index.js';
import { currentParty, snapValue } from './party.js';

export interface Settings {
  party_mode: 'personal' | 'party' | 'bar';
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
  autoplay_when_empty: 'off' | 'shuffle_library' | 'radio';
  join_locked: boolean;
  listen_port: number;
  admin_lan_access: boolean;
  output_on_loss: 'wait' | 'default';
  guests_can_change_volume: boolean;
  radio_weekly_refetch: boolean;
  https_enabled: boolean;
  chosen_lan_ip: string | null;
  playback_position_ms: number;
  join_approval: 'off' | 'on';
  auto_approve_returning_minutes: number;
  source_mode: 'all' | 'allowlist';
  waiters_can_approve_tokens: boolean;
  waiters_can_grant_tokens: boolean;
  waiters_control_queue: boolean;
  waiter_max_discount_pct: number;
  kick_removes_queue: boolean;
  venue_name: string;
  venue_logo_file: string | null;
  currency: string;
  default_locale: 'en' | 'hr' | 'fr' | 'de' | 'pl';
  report_locale: 'en' | 'hr' | 'fr' | 'de' | 'pl';
  accent_color: string;
  timezone: string;
  base_url_override: string | null;
  languages_enabled: ('en' | 'hr' | 'fr' | 'de' | 'pl')[];
  token_price_minor: number;
  paid_priority: 'none' | 'bump';
  max_paid_pending_per_user: number;
  unspent_tokens_at_end: 'expire' | 'refund_to_tab' | 'carry_over';
  token_request_ttl_min: number;
  table_open_requires_staff: boolean;
  guest_can_create_tables: boolean;
  orders_require_accept: boolean;
  allow_ordering_without_table: boolean;
  table_tab_visibility: 'all' | 'own_only';
  enforce_seats: boolean;
  hide_sold_out: boolean;
  tab_credit_limit_minor: number | null;
  escalate_order_after_min: number;
  escalate_join_after_min: number;
  escalate_bill_after_min: number;
  message_max_len: number;
  sponsor_rotation_seconds: number;
  retention_days: number;
  ledger_hash_chain: boolean;
  queue_skip_enabled: boolean;
  queue_skip_price_minor: number;
  radio_countries: string[];
  tv_show_now_playing: boolean;
  tv_show_queue: boolean;
  tv_show_qr: boolean;
  tv_show_sponsors: boolean;
  tv_show_products: boolean;
  tv_show_names: boolean;
  explicit_filter: boolean;
  guests_can_queue: boolean;
  guests_can_skip: boolean;
  trust_this_pc: boolean;
  require_qr_to_join: boolean;
  ui_theme: 'amber' | 'ocean' | 'forest' | 'light';
}

export const SETTING_DEFAULTS: Settings = {
  party_mode: 'party',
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
  join_approval: 'off',
  auto_approve_returning_minutes: 0,
  source_mode: 'all',
  waiters_can_approve_tokens: true,
  waiters_can_grant_tokens: false,
  waiters_control_queue: false,
  waiter_max_discount_pct: 0,
  kick_removes_queue: true,
  venue_name: '',
  venue_logo_file: null,
  currency: 'EUR',
  default_locale: 'hr',
  report_locale: 'hr',
  accent_color: '#9a3412',
  timezone: 'Europe/Zagreb',
  base_url_override: null,
  languages_enabled: ['en', 'hr', 'fr', 'de', 'pl'],
  token_price_minor: 0,
  paid_priority: 'none',
  max_paid_pending_per_user: 5,
  unspent_tokens_at_end: 'expire',
  token_request_ttl_min: 30,
  table_open_requires_staff: false,
  guest_can_create_tables: true,
  orders_require_accept: false,
  allow_ordering_without_table: false,
  table_tab_visibility: 'all',
  enforce_seats: false,
  hide_sold_out: false,
  tab_credit_limit_minor: null,
  escalate_order_after_min: 3,
  escalate_join_after_min: 5,
  escalate_bill_after_min: 2,
  message_max_len: 500,
  sponsor_rotation_seconds: 8,
  retention_days: 90,
  ledger_hash_chain: true,
  queue_skip_enabled: false,
  queue_skip_price_minor: 0,
  radio_countries: ['HR'],
  tv_show_now_playing: true,
  tv_show_queue: true,
  tv_show_qr: true,
  tv_show_sponsors: true,
  tv_show_products: true,
  tv_show_names: true,
  explicit_filter: false,
  guests_can_queue: true,
  guests_can_skip: true,
  trust_this_pc: true,
  require_qr_to_join: false,
  ui_theme: 'amber',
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

  /** Live setting until an event is started; then the snapshot taken at start. */
  event<K extends SettingKey>(key: K): Settings[K] {
    const snapped = snapValue(currentParty(this.db), key);
    if (snapped === undefined) return this.get(key);
    return snapped as Settings[K];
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
