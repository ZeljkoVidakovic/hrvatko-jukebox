import QRCode from 'qrcode';
import type { FastifyInstance } from 'fastify';
import type { HostContext } from '../../context.js';
import { currentParty } from '../../services/party.js';

export function registerTvRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.get('/api/tv', { config: { auth: 'public' } }, async () => tvPayload(ctx));
  app.get('/api/admin/tv', { config: { auth: 'admin' } }, async () => tvPayload(ctx));
}

async function tvPayload(ctx: HostContext) {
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
  const showSponsors = ctx.settings.get('tv_show_sponsors');
  return {
    venueName: venue.name || 'Hrvatko Jukebox',
    partyName: event?.name || party?.name || venue.name || 'Hrvatko Jukebox',
    currency: venue.currency,
    accentColor: venue.accentColor,
    joinUrl: shortUrl,
    qrSvg: shortSvg,
    nowPlaying: queue.nowPlaying,
    playback: ctx.player.view(),
    queue: ctx.settings.get('tv_show_queue') ? queue.items.slice(0, 8) : [],
    sponsors: showSponsors ? ctx.sponsors.forScreen() : [],
    highlights: ctx.settings.get('tv_show_products') ? highlights : [],
    rotationSeconds: ctx.settings.get('sponsor_rotation_seconds'),
    show: {
      nowPlaying: ctx.settings.get('tv_show_now_playing'),
      queue: ctx.settings.get('tv_show_queue'),
      qr: ctx.settings.get('tv_show_qr'),
      sponsors: showSponsors,
      products: ctx.settings.get('tv_show_products'),
    },
  };
}
