import type { I18nMap } from '@hrvatko-jukebox/shared';
import type { DB } from '../db/index.js';
import { HttpError } from '../http/errors.js';
import type { LiveHub } from './hub.js';
import { currentParty, readModules } from './party.js';
import { inWindow } from './schedule.js';
import type { SettingsService } from './settings.js';

export interface SponsorRow {
  id: number;
  name: string;
  link_url: string | null;
  image_file: string;
  weight: number;
  active: number;
  starts_at: number | null;
  ends_at: number | null;
  days_mask: number;
  time_from: string | null;
  time_to: string | null;
  max_impressions: number | null;
  alt_i18n: string | null;
  archived: number;
  placement: 'guest' | 'tv' | 'both';
}

export function eligibleSponsors(rows: SponsorRow[], now: number, timeZone: string, impressions: Map<number, number>): SponsorRow[] {
  return rows.filter((row) => {
    if (row.active !== 1 || row.archived === 1) return false;
    if (!inWindow({
      now,
      timeZone,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      daysMask: row.days_mask,
      timeFrom: row.time_from,
      timeTo: row.time_to,
    })) {
      return false;
    }
    if (row.max_impressions != null && (impressions.get(row.id) ?? 0) >= row.max_impressions) return false;
    return true;
  });
}

/** Weighted pick that avoids repeating the previous id when another choice exists. */
export function pickSponsor(rows: { id: number; weight: number }[], previousId: number | null, random: () => number): number | null {
  const pool = rows.filter((row) => row.id !== previousId || rows.length === 1);
  const total = pool.reduce((sum, row) => sum + row.weight, 0);
  if (total <= 0) return null;
  let cursor = random() * total;
  for (const row of pool) {
    cursor -= row.weight;
    if (cursor <= 0) return row.id;
  }
  return pool[pool.length - 1]?.id ?? null;
}

function placementOf(value: unknown): 'guest' | 'tv' | 'both' | null {
  if (value === 'guest' || value === 'tv' || value === 'both') return value;
  return null;
}

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, 'VALIDATION', 'Link must be an http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'VALIDATION', 'Link must be an http(s) URL');
  }
  return url.toString();
}

export class SponsorService {
  constructor(
    private readonly db: DB,
    private readonly settings: SettingsService,
    private readonly hub: LiveHub,
  ) {}

  forScreen() {
    const rows = this.db.prepare('SELECT * FROM sponsors').all() as SponsorRow[];
    return eligibleSponsors(
      rows.filter((row) => row.placement !== 'guest'),
      Date.now(),
      this.settings.get('timezone'),
      new Map(),
    ).map((row) => ({
      id: row.id,
      name: row.name,
      linkUrl: row.link_url,
      image: row.image_file ? `/api/sponsor-image/${row.id}` : null,
      weight: row.weight,
    }));
  }

  active(isStaff: boolean) {
    if (isStaff) return [];
    const party = currentParty(this.db);
    if (party && !readModules(party.modules).sponsors) return [];
    const rows = this.db.prepare('SELECT * FROM sponsors').all() as SponsorRow[];
    const counts = new Map<number, number>();
    if (party) {
      const stats = this.db
        .prepare('SELECT sponsor_id, sum(impressions) AS n FROM sponsor_stats WHERE party_id = ? GROUP BY sponsor_id')
        .all(party.id) as { sponsor_id: number; n: number }[];
      for (const stat of stats) counts.set(stat.sponsor_id, stat.n);
    }
    return eligibleSponsors(
      rows.filter((row) => row.placement !== 'tv'),
      Date.now(),
      this.settings.get('timezone'),
      counts,
    ).map((row) => ({
      id: row.id,
      name: row.name,
      linkUrl: row.link_url,
      image: row.image_file ? `/api/sponsor-image/${row.id}` : null,
      alt: row.alt_i18n ? (JSON.parse(row.alt_i18n) as I18nMap) : {},
      weight: row.weight,
      rotationSeconds: this.settings.get('sponsor_rotation_seconds'),
    }));
  }

  record(userId: string, impressions: { id: number; n: number }[], clicks: number[]): void {
    const party = currentParty(this.db);
    if (!party) return;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: this.settings.get('timezone') }).format(new Date());
    const run = this.db.transaction(() => {
      for (const impression of impressions) {
        if (!this.dedupe(impression.id, userId, 'impression', 5 * 60_000)) continue;
        this.addStat(impression.id, party.id, day, impression.n, 0);
      }
      for (const id of clicks) {
        if (!this.dedupe(id, userId, 'click', 10_000)) continue;
        this.addStat(id, party.id, day, 0, 1);
      }
    });
    run();
  }

  create(input: { name: string; linkUrl?: string | null; alt?: I18nMap; weight: number }): number {
    const info = this.db
      .prepare(
        `INSERT INTO sponsors(name, link_url, image_file, alt_i18n, weight, active, created_at, placement) VALUES (?, ?, '', ?, ?, 1, ?, 'both')`,
      )
      .run(input.name, input.linkUrl ? safeHttpUrl(input.linkUrl) : null, JSON.stringify(input.alt ?? {}), input.weight, Date.now());
    this.hub.broadcast({ type: 'sponsors.updated', rev: Date.now() });
    return Number(info.lastInsertRowid);
  }

  setImage(id: number, file: string): void {
    this.db.prepare('UPDATE sponsors SET image_file = ? WHERE id = ?').run(file, id);
    this.hub.broadcast({ type: 'sponsors.updated', rev: Date.now() });
  }

  patch(id: number, fields: Record<string, unknown>): void {
    const row = this.db.prepare('SELECT * FROM sponsors WHERE id = ?').get(id) as SponsorRow | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'Sponsor not found');
    const link = fields.linkUrl === undefined ? row.link_url : fields.linkUrl ? safeHttpUrl(String(fields.linkUrl)) : null;
    this.db
      .prepare(
        `UPDATE sponsors SET name = ?, link_url = ?, weight = ?, active = ?, starts_at = ?, ends_at = ?, days_mask = ?, time_from = ?, time_to = ?, max_impressions = ?, alt_i18n = ?, archived = ?, placement = ? WHERE id = ?`,
      )
      .run(
        fields.name ?? row.name,
        link,
        fields.weight ?? row.weight,
        fields.active === undefined ? row.active : fields.active ? 1 : 0,
        fields.startsAt === undefined ? row.starts_at : fields.startsAt,
        fields.endsAt === undefined ? row.ends_at : fields.endsAt,
        fields.daysMask ?? row.days_mask,
        fields.timeFrom === undefined ? row.time_from : fields.timeFrom,
        fields.timeTo === undefined ? row.time_to : fields.timeTo,
        fields.maxImpressions === undefined ? row.max_impressions : fields.maxImpressions,
        fields.alt ? JSON.stringify(fields.alt) : row.alt_i18n,
        fields.archived ? 1 : row.archived,
        placementOf(fields.placement) ?? row.placement ?? 'both',
        id,
      );
    this.hub.broadcast({ type: 'sponsors.updated', rev: Date.now() });
  }

  stats(partyId: string | undefined) {
    return this.db
      .prepare(
        `SELECT s.id, s.name, coalesce(sum(st.impressions), 0) AS impressions, coalesce(sum(st.clicks), 0) AS clicks
         FROM sponsors s LEFT JOIN sponsor_stats st ON st.sponsor_id = s.id AND (? IS NULL OR st.party_id = ?)
         GROUP BY s.id ORDER BY s.id`,
      )
      .all(partyId ?? null, partyId ?? null);
  }

  private dedupe(sponsorId: number, userId: string, kind: 'impression' | 'click', windowMs: number): boolean {
    const row = this.db
      .prepare('SELECT at FROM sponsor_dedupe WHERE sponsor_id = ? AND user_id = ? AND kind = ?')
      .get(sponsorId, userId, kind) as { at: number } | undefined;
    if (row && Date.now() - row.at < windowMs) return false;
    this.db
      .prepare(
        `INSERT INTO sponsor_dedupe(sponsor_id, user_id, kind, at) VALUES (?, ?, ?, ?)
         ON CONFLICT(sponsor_id, user_id, kind) DO UPDATE SET at = excluded.at`,
      )
      .run(sponsorId, userId, kind, Date.now());
    return true;
  }

  private addStat(sponsorId: number, partyId: string, day: string, impressions: number, clicks: number): void {
    this.db
      .prepare(
        `INSERT INTO sponsor_stats(sponsor_id, party_id, day, impressions, clicks) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(sponsor_id, party_id, day) DO UPDATE SET impressions = impressions + excluded.impressions, clicks = clicks + excluded.clicks`,
      )
      .run(sponsorId, partyId, day, impressions, clicks);
  }
}
