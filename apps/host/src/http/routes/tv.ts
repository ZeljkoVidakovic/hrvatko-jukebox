import QRCode from 'qrcode';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { HostContext } from '../../context.js';
import { currentParty } from '../../services/party.js';

const SCREENS = ['queue', 'menu', 'sponsors', 'mixed', 'names'] as const;
type TvScreen = (typeof SCREENS)[number];

export function registerTvRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/tv', { config: { auth: 'public' } }, async (request) => {
    const query = z
      .object({
        screen: z.string().optional(),
        tvId: z.string().optional(),
      })
      .parse(request.query);
    const stored = ctx.tvs.screenOf(query.tvId);
    return tvPayload(ctx, query.screen || stored, query.tvId);
  });
  app.get('/api/admin/tv', { config: { auth: 'admin' } }, async () => tvPayload(ctx));
  app.get('/api/admin/tvs', { config: { auth: 'staff' } }, async () => ({
    tvs: ctx.tvs.list(),
    tvUrl: `${ctx.net.origin()}/tv`,
    pairUrl: `${ctx.net.origin()}/tv`,
    castAppId: ctx.settings.raw('cast_app_id') || '',
  }));
  app.get('/api/admin/tvs/discover', { config: { auth: 'staff' } }, async () => {
    const { scanSsdp } = await import('../../services/ssdp.js');
    const { mergeTvLists, classifyMdns } = await import('../../services/discovery.js');
    const ssdp = await scanSsdp(process.env.VITEST ? 50 : 1200);
    const mdns = ctx.mdns.snapshot().map((row) => ({
      id: `mdns:${row.type}:${row.ip}`,
      name: row.name,
      type: classifyMdns(row.type),
      ip: row.ip,
      port: row.port,
      canCastPage: row.type === 'googlecast',
      canPlayAudio: row.type === 'googlecast' || row.type === 'airplay',
    }));
    return {
      tvs: mergeTvLists(ctx.tvs.list(), [...ssdp, ...mdns]),
      castAppId: ctx.settings.raw('cast_app_id') || '',
      pairUrl: `${ctx.net.origin()}/tv`,
    };
  });
  app.post('/api/admin/tvs/dlna/play', { config: { auth: 'staff' } }, async (request) => {
    const { dlnaSetAvTransportXml } = await import('../../services/discovery.js');
    const body = z.object({ location: z.string().url(), streamUrl: z.string().url().optional() }).parse(request.body);
    const trackId = ctx.player.view().trackId;
    const origin = ctx.net.origin();
    const streamUrl = body.streamUrl || (trackId ? `${origin}/api/stream/${trackId}` : `${origin}/api/stream/current`);
    return { soap: dlnaSetAvTransportXml(streamUrl), location: body.location, note: 'This TV can play music, not the TV screen.' };
  });
  app.get('/api/admin/cast', { config: { auth: 'staff' } }, async () => {
    const { castReceiverUrl } = await import('../../services/discovery.js');
    const appId = ctx.settings.raw('cast_app_id') || '';
    return { cast: castReceiverUrl(ctx.net.origin(), 'mixed', appId) };
  });
  app.patch('/api/admin/tvs/:id', { config: { auth: 'staff' } }, async (request) => {
    const body = z
      .object({ name: z.string().max(80).optional(), screen: z.string().optional(), showNames: z.boolean().optional() })
      .parse(request.body);
    return ctx.tvs.patch((request.params as { id: string }).id, body);
  });
  app.post('/api/admin/tvs/:id/announce', { config: { auth: 'staff' } }, async (request) => {
    const body = z
      .object({
        text: z.string().min(1).max(280),
        durationS: z.number().int().min(3).max(600),
        image: z.string().max(400).nullable().optional(),
      })
      .parse(request.body);
    return ctx.tvs.announce((request.params as { id: string }).id, body);
  });
  app.post('/api/admin/tvs/announce', { config: { auth: 'staff' } }, async (request) => {
    const body = z
      .object({
        text: z.string().min(1).max(280),
        durationS: z.number().int().min(3).max(600),
        image: z.string().max(400).nullable().optional(),
      })
      .parse(request.body);
    return ctx.tvs.announce('all', body);
  });
  app.delete('/api/admin/tvs/:id', { config: { auth: 'staff' } }, async (request) => {
    ctx.tvs.forget((request.params as { id: string }).id);
    return { ok: true };
  });
}

function showFor(
  screen: string | undefined,
  saved: { nowPlaying: boolean; queue: boolean; qr: boolean; sponsors: boolean; products: boolean; names: boolean },
) {
  const kind = screenKind(screen);
  if (kind === 'queue') return { nowPlaying: true, queue: true, qr: true, sponsors: false, products: false, names: true };
  if (kind === 'menu' || kind === 'promo') return { nowPlaying: true, queue: false, qr: false, sponsors: false, products: true, names: false };
  if (kind === 'sponsors') return { nowPlaying: false, queue: false, qr: true, sponsors: true, products: false, names: false };
  if (kind === 'mixed') return { nowPlaying: true, queue: true, qr: true, sponsors: true, products: true, names: true };
  if (kind === 'names') return { nowPlaying: false, queue: false, qr: true, sponsors: false, products: false, names: true };
  return saved;
}

function screenKind(screen: string | undefined): TvScreen | 'promo' | undefined {
  if (!screen) return undefined;
  if (screen.startsWith('promo:')) return 'promo';
  if ((SCREENS as readonly string[]).includes(screen)) return screen as TvScreen;
  return undefined;
}

async function tvPayload(ctx: HostContext, screen?: string, tvId?: string) {
  const queue = ctx.queue.list();
  const venue = ctx.events.publicVenue();
  const event = ctx.events.publicEvent();
  const party = currentParty(ctx.db);
  const shortUrl = ctx.net.shortJoinUrl();
  const shortSvg = await QRCode.toString(shortUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const menu = ctx.catalog.menu();
  let highlights = [
    ...menu.featured,
    ...menu.categories.flatMap((category) => category.products),
    ...menu.uncategorised,
  ].slice(0, 8);
  const promoId = screen?.startsWith('promo:') ? Number(screen.slice(6)) : null;
  if (promoId) {
    const all = [
      ...menu.featured,
      ...menu.categories.flatMap((category) => category.products),
      ...menu.uncategorised,
    ];
    highlights = all.filter((item) => item.id === promoId).slice(0, 1);
  }
  const saved = {
    nowPlaying: ctx.settings.get('tv_show_now_playing'),
    queue: ctx.settings.get('tv_show_queue'),
    qr: ctx.settings.get('tv_show_qr'),
    sponsors: ctx.settings.get('tv_show_sponsors'),
    products: ctx.settings.get('tv_show_products'),
    names: ctx.settings.get('tv_show_names'),
  };
  const show = showFor(screen, saved);
  if (tvId) {
    const row = ctx.tvs.list().find((item) => item.id === tvId);
    if (row && row.showNames === false) show.names = false;
  }
  const screens = await Promise.all(
    SCREENS.map(async (id) => {
      const url = `${ctx.net.origin()}/tv?screen=${id}`;
      const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      return { id, url, qrSvg };
    }),
  );
  return {
    venueName: venue.name || 'Hrvatko Jukebox',
    partyName: event?.name || party?.name || venue.name || 'Hrvatko Jukebox',
    logoUrl: venue.logoUrl,
    currency: venue.currency,
    accentColor: venue.accentColor,
    joinUrl: shortUrl,
    qrSvg: shortSvg,
    screen: screen ?? 'mixed',
    screens,
    nowPlaying: queue.nowPlaying,
    playback: ctx.player.view(),
    queue: show.queue ? queue.items.slice(0, 8) : [],
    sponsors: show.sponsors ? ctx.sponsors.forScreen() : [],
    highlights: show.products ? highlights : [],
    rotationSeconds: ctx.settings.get('sponsor_rotation_seconds'),
    guests: show.names ? ctx.queue.approvedNicknames() : [],
    radio: ctx.settings.get('player_mode') === 'radio' ? ctx.radio.now('tv') : null,
    show,
  };
}
