import QRCode from 'qrcode';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { HostContext } from '../../context.js';
import { currentParty } from '../../services/party.js';

const SCREENS = ['queue', 'menu', 'sponsors', 'mixed'] as const;
type TvScreen = (typeof SCREENS)[number];

export function registerTvRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/tv', { config: { auth: 'public' } }, async (request) => {
    const query = z.object({ screen: z.enum(SCREENS).optional() }).parse(request.query);
    return tvPayload(ctx, query.screen);
  });
  app.get('/api/admin/tv', { config: { auth: 'admin' } }, async () => tvPayload(ctx));
}

function showFor(screen: TvScreen | undefined, saved: { nowPlaying: boolean; queue: boolean; qr: boolean; sponsors: boolean; products: boolean }) {
  if (screen === 'queue') return { nowPlaying: true, queue: true, qr: true, sponsors: false, products: false };
  if (screen === 'menu') return { nowPlaying: true, queue: false, qr: false, sponsors: false, products: true };
  if (screen === 'sponsors') return { nowPlaying: false, queue: false, qr: true, sponsors: true, products: false };
  if (screen === 'mixed') return { nowPlaying: true, queue: true, qr: true, sponsors: true, products: true };
  return saved;
}

async function tvPayload(ctx: HostContext, screen?: TvScreen) {
  const queue = ctx.queue.list();
  const venue = ctx.events.publicVenue();
  const event = ctx.events.publicEvent();
  const party = currentParty(ctx.db);
  const shortUrl = ctx.net.shortJoinUrl();
  const shortSvg = await QRCode.toString(shortUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const menu = ctx.catalog.menu();
  const highlights = [
    ...menu.featured,
    ...menu.categories.flatMap((category) => category.products),
    ...menu.uncategorised,
  ].slice(0, 8);
  const saved = {
    nowPlaying: ctx.settings.get('tv_show_now_playing'),
    queue: ctx.settings.get('tv_show_queue'),
    qr: ctx.settings.get('tv_show_qr'),
    sponsors: ctx.settings.get('tv_show_sponsors'),
    products: ctx.settings.get('tv_show_products'),
  };
  const show = showFor(screen, saved);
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
    show,
  };
}
