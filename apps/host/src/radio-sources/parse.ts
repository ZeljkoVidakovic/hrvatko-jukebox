import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import type { FetchContext, StationInput } from './types.js';
import { keepHttp } from './types.js';

export function sha1(value: string): string {
  return createHash('sha1').update(value).digest('hex');
}

export function parseM3u(text: string): StationInput[] {
  const lines = text.split(/\r?\n/);
  const stations: StationInput[] = [];
  let pending: { name?: string; logo?: string } | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#EXTM3U')) continue;
    if (trimmed.startsWith('#EXTINF')) {
      const logo = /tvg-logo="([^"]*)"/.exec(trimmed)?.[1];
      const name = trimmed.split(',').slice(1).join(',').trim();
      pending = { name, logo };
      continue;
    }
    if (trimmed.startsWith('#')) continue;
    stations.push({
      externalId: sha1(trimmed),
      name: pending?.name || trimmed,
      streamUrl: trimmed,
      faviconUrl: pending?.logo,
    });
    pending = null;
  }
  return keepHttp(stations);
}

export function parsePls(text: string): StationInput[] {
  const files = new Map<string, string>();
  const titles = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const file = /^File(\d+)=(.*)$/i.exec(line.trim());
    if (file?.[1] && file[2]) files.set(file[1], file[2].trim());
    const title = /^Title(\d+)=(.*)$/i.exec(line.trim());
    if (title?.[1] && title[2]) titles.set(title[1], title[2].trim());
  }
  return keepHttp(
    [...files.entries()].map(([index, url]) => ({
      externalId: sha1(url),
      name: titles.get(index) || url,
      streamUrl: url,
    })),
  );
}

export function parseJsonList(
  body: unknown,
  itemsPath: string,
  map: Record<string, string>,
): StationInput[] {
  let cursor: unknown = body;
  for (const part of itemsPath.split('.').filter(Boolean)) {
    if (!cursor || typeof cursor !== 'object') return [];
    cursor = (cursor as Record<string, unknown>)[part];
  }
  if (!Array.isArray(cursor)) return [];
  return keepHttp(
    cursor.map((row) => {
      const record = row as Record<string, unknown>;
      const pick = (key: string | undefined): string => (key ? String(record[key] ?? '') : '');
      const streamUrl = pick(map.streamUrl);
      return {
        externalId: sha1(streamUrl),
        name: pick(map.name) || streamUrl,
        streamUrl,
        faviconUrl: pick(map.favicon) || undefined,
        country: pick(map.country) || undefined,
        tags: pick(map.tags) || undefined,
        codec: pick(map.codec) || undefined,
        bitrate: map.bitrate ? Number(record[map.bitrate]) || undefined : undefined,
      };
    }),
  );
}

export function mapRadioBrowser(rows: unknown[]): StationInput[] {
  return keepHttp(
    rows.map((row) => {
      const station = row as Record<string, unknown>;
      const streamUrl = String(station.url_resolved || station.url || '');
      return {
        externalId: String(station.stationuuid || sha1(streamUrl)),
        name: String(station.name || streamUrl),
        streamUrl: String(station.url || streamUrl),
        urlResolved: station.url_resolved ? String(station.url_resolved) : undefined,
        homepage: station.homepage ? String(station.homepage) : undefined,
        faviconUrl: station.favicon ? String(station.favicon) : undefined,
        codec: station.codec ? String(station.codec) : undefined,
        bitrate: Number(station.bitrate) || undefined,
        hls: Number(station.hls) === 1,
        country: station.country ? String(station.country) : undefined,
        countrycode: station.countrycode ? String(station.countrycode) : undefined,
        language: station.language ? String(station.language) : undefined,
        tags: station.tags ? String(station.tags) : undefined,
        votes: Number(station.votes) || 0,
        lastCheckOk: Number(station.lastcheckok) === 1,
      };
    }),
  );
}

export async function fetchRadioBrowser(
  config: Record<string, unknown>,
  ctx: FetchContext,
): Promise<StationInput[]> {
  const base = typeof config.baseUrl === 'string' ? config.baseUrl.replace(/\/$/, '') : await discoverServer(ctx);
  const params = new URLSearchParams();
  if (typeof config.countrycode === 'string') params.set('countrycode', config.countrycode);
  if (typeof config.tag === 'string') params.set('tag', config.tag);
  if (typeof config.language === 'string') params.set('language', config.language);
  if (typeof config.name === 'string') params.set('name', config.name);
  params.set('order', config.order === 'clickcount' || config.order === 'name' ? config.order : 'votes');
  params.set('reverse', 'true');
  params.set('hidebroken', config.hidebroken === false ? 'false' : 'true');
  const limit = Math.min(5000, Math.max(1, Number(config.limit) || 500));
  params.set('limit', String(limit));
  const response = await ctx.get(`${base}/json/stations/search?${params.toString()}`);
  if (!Array.isArray(response.json)) throw new Error(`Radio Browser returned ${response.status}`);
  return mapRadioBrowser(response.json);
}

async function discoverServer(ctx: FetchContext): Promise<string> {
  try {
    const listed = await ctx.get('https://all.api.radio-browser.info/json/servers');
    if (Array.isArray(listed.json) && listed.json.length > 0) {
      const row = listed.json[Math.floor(Math.random() * listed.json.length)] as { name?: string };
      if (row.name) return `https://${row.name}`;
    }
  } catch {
    /* fall through to DNS */
  }
  const records = await dns.resolve('all.api.radio-browser.info');
  const ip = records[Math.floor(Math.random() * records.length)];
  if (!ip) throw new Error('Radio Browser servers could not be discovered');
  return `https://${ip}`;
}

export async function fetchSource(
  type: string,
  config: Record<string, unknown>,
  ctx: FetchContext,
): Promise<StationInput[]> {
  if (type === 'manual') return [];
  if (type === 'radio_browser') return fetchRadioBrowser(config, ctx);
  const url = String(config.url || '');
  if (!url) throw new Error('Source has no url');
  const response = await ctx.get(url);
  if (response.status >= 400) throw new Error(`Source returned ${response.status}`);
  if (type === 'm3u') return parseM3u(response.text);
  if (type === 'pls') return parsePls(response.text);
  if (type === 'json') {
    const map = (config.map as Record<string, string> | undefined) ?? { name: 'name', streamUrl: 'url' };
    return parseJsonList(response.json, String(config.itemsPath || 'stations'), map);
  }
  throw new Error(`Unknown source type ${type}`);
}

export function createIcyParser(metaInt: number, onTitle: (title: string) => void) {
  let pending = Buffer.alloc(0);
  let inMeta = false;
  let metaLen = 0;
  return {
    push(chunk: Buffer): Buffer {
      pending = Buffer.concat([pending, chunk]);
      if (!metaInt) {
        const audio = pending;
        pending = Buffer.alloc(0);
        return audio;
      }
      const audio: Buffer[] = [];
      while (pending.length > 0) {
        if (!inMeta) {
          if (pending.length < metaInt) break;
          audio.push(pending.subarray(0, metaInt));
          pending = pending.subarray(metaInt);
          inMeta = true;
        }
        if (inMeta && metaLen === 0) {
          if (pending.length < 1) break;
          metaLen = pending[0]! * 16;
          pending = pending.subarray(1);
          if (metaLen === 0) {
            inMeta = false;
            continue;
          }
        }
        if (inMeta && metaLen > 0) {
          if (pending.length < metaLen) break;
          const text = pending.subarray(0, metaLen).toString('utf8');
          const match = /StreamTitle='([^']*)'/.exec(text);
          if (match?.[1]) onTitle(match[1]);
          pending = pending.subarray(metaLen);
          metaLen = 0;
          inMeta = false;
        }
      }
      return Buffer.concat(audio);
    },
  };
}
