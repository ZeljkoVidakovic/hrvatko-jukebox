import type { DB } from '../db/index.js';

export interface PartyRow {
  id: string;
  name: string | null;
  join_token: string;
  status: string;
  mode: string;
  lifecycle: string;
  modules: string;
  settings_snapshot: string | null;
  token_price_minor: number | null;
  started_at: number | null;
  closed_at: number | null;
  notes: string | null;
  created_at: number;
  ended_at: number | null;
}

export interface Modules {
  jukebox: boolean;
  ordering: boolean;
  tokens: boolean;
  sponsors: boolean;
}

export function currentParty(db: DB): PartyRow | undefined {
  return db
    .prepare(`SELECT * FROM parties WHERE status = 'active' ORDER BY created_at LIMIT 1`)
    .get() as PartyRow | undefined;
}

export function partyById(db: DB, id: string): PartyRow | undefined {
  return db.prepare('SELECT * FROM parties WHERE id = ?').get(id) as PartyRow | undefined;
}

export function readModules(raw: string | null | undefined): Modules {
  try {
    const parsed = JSON.parse(raw || '{}') as Partial<Modules>;
    return {
      jukebox: parsed.jukebox !== false,
      ordering: parsed.ordering === true,
      tokens: parsed.tokens === true,
      sponsors: parsed.sponsors === true,
    };
  } catch {
    return { jukebox: true, ordering: false, tokens: false, sponsors: false };
  }
}

/** Value frozen on the open event, or undefined when the night has not been started. */
export function snapValue(party: PartyRow | undefined, key: string): unknown {
  if (!party?.settings_snapshot) return undefined;
  try {
    const snap = JSON.parse(party.settings_snapshot) as Record<string, unknown>;
    return Object.prototype.hasOwnProperty.call(snap, key) ? snap[key] : undefined;
  } catch {
    return undefined;
  }
}

export function modulesForMode(mode: string): Modules {
  if (mode === 'bar') return { jukebox: false, ordering: true, tokens: false, sponsors: false };
  if (mode === 'both') return { jukebox: true, ordering: true, tokens: true, sponsors: false };
  return { jukebox: true, ordering: false, tokens: false, sponsors: false };
}
