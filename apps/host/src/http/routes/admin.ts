import { loginBodySchema, passwordChangeSchema, renameUserSchema, settingsPatchSchema } from '@hrvatko-jukebox/shared';
import { ensureOwner } from '../../services/staff.js';
import { sha256 } from '../../util/hash.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { publicSettings, type HostContext } from '../../context.js';
import { currentParty } from '../../services/party.js';
import { spawnRestartedHost } from '../../restart.js';
import { SETTING_DEFAULTS, type SettingKey, type Settings } from '../../services/settings.js';
import { HttpError } from '../errors.js';

export function registerAdminRoutes(app: FastifyInstance, ctx: HostContext): void {
  app.post('/api/admin/login', { config: { auth: 'public' } }, async (request, reply) => {
    const body = loginBodySchema.parse(request.body);
    try {
      const session = ctx.auth.login(body.password, request.ip, request.headers['user-agent']);
      ensureOwner(ctx.db, ctx.settings.raw('admin_password_hash'));
      ctx.staff.openOwnerSession(sha256(session.adminToken), request.ip, request.headers['user-agent']);
      return session;
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) {
        const details = error.details as { retryAfterSec?: number } | undefined;
        if (details?.retryAfterSec) reply.header('retry-after', String(details.retryAfterSec));
      }
      throw error;
    }
  });

  app.post('/api/admin/logout', { config: { auth: 'admin' } }, async (request) => {
    const header = request.headers.authorization;
    const adminHeader = request.headers['x-admin-token'];
    const token =
      (Array.isArray(adminHeader) ? adminHeader[0] : adminHeader) ||
      (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    ctx.auth.logout(token);
    return { ok: true };
  });

  app.post('/api/admin/password', { config: { auth: 'admin' } }, async (request) => {
    const body = passwordChangeSchema.parse(request.body);
    ctx.auth.changePassword(body.old, body.new);
    ensureOwner(ctx.db, ctx.settings.raw('admin_password_hash'));
    const owner = ctx.staff.ownerId();
    if (owner) ctx.db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').run(owner);
    return { ok: true };
  });

  app.get('/api/admin/audit', { config: { auth: 'admin' } }, async () => ({
    entries: ctx.audit.recent(),
  }));

  app.get('/api/admin/party', { config: { auth: 'admin' } }, async () => ({
    joinToken: ctx.auth.joinToken(),
    partyMode: ctx.settings.get('party_mode'),
    joinLocked: ctx.settings.get('join_locked'),
  }));

  app.get('/api/admin/settings', { config: { auth: 'admin' } }, async () => settingsView(ctx));

  app.patch('/api/admin/settings', { config: { auth: 'admin' } }, async (request) => {
    const body = settingsPatchSchema.parse(request.body);
    const map: Record<string, SettingKey> = {
      partyMode: 'party_mode',
      perUserLimit: 'per_user_limit',
      allowDuplicates: 'allow_duplicates',
      replayCooldownMin: 'replay_cooldown_min',
      queueMode: 'queue_mode',
      allowGuestUploads: 'allow_guest_uploads',
      maxUploadMb: 'max_upload_mb',
      maxUploadsPerUser: 'max_uploads_per_user',
      guestUploadQuotaMb: 'guest_upload_quota_mb',
      autoplayWhenEmpty: 'autoplay_when_empty',
      joinLocked: 'join_locked',
      adminLanAccess: 'admin_lan_access',
      outputOnLoss: 'output_on_loss',
      onBridgeLost: 'on_bridge_lost',
      bridgeLostTimeoutS: 'bridge_lost_timeout_s',
      bridgeResumeWindowMin: 'bridge_resume_window_min',
      radioAutoReturn: 'radio_auto_return',
      radioAutoReturnN: 'radio_auto_return_n',
      radioWeeklyRefetch: 'radio_weekly_refetch',
      httpsEnabled: 'https_enabled',
      chosenLanIp: 'chosen_lan_ip',
      guestsCanChangeVolume: 'guests_can_change_volume',
      joinApproval: 'join_approval',
      autoApproveReturningMinutes: 'auto_approve_returning_minutes',
      waitersCanApproveTokens: 'waiters_can_approve_tokens',
      waitersCanGrantTokens: 'waiters_can_grant_tokens',
      waitersControlQueue: 'waiters_control_queue',
      waiterMaxDiscountPct: 'waiter_max_discount_pct',
      kickRemovesQueue: 'kick_removes_queue',
      tableOpenRequiresStaff: 'table_open_requires_staff',
      guestCanCreateTables: 'guest_can_create_tables',
      ordersRequireAccept: 'orders_require_accept',
      allowOrderingWithoutTable: 'allow_ordering_without_table',
      tableTabVisibility: 'table_tab_visibility',
      enforceSeats: 'enforce_seats',
      hideSoldOut: 'hide_sold_out',
      tabCreditLimitMinor: 'tab_credit_limit_minor',
      escalateOrderAfterMin: 'escalate_order_after_min',
      escalateJoinAfterMin: 'escalate_join_after_min',
      escalateBillAfterMin: 'escalate_bill_after_min',
      messageMaxLen: 'message_max_len',
      sponsorRotationSeconds: 'sponsor_rotation_seconds',
      retentionDays: 'retention_days',
      ledgerHashChain: 'ledger_hash_chain',
      queueSkipEnabled: 'queue_skip_enabled',
      queueSkipPriceMinor: 'queue_skip_price_minor',
      tvShowNowPlaying: 'tv_show_now_playing',
      tvShowQueue: 'tv_show_queue',
      tvShowQr: 'tv_show_qr',
      tvShowSponsors: 'tv_show_sponsors',
      tvShowProducts: 'tv_show_products',
      tvShowNames: 'tv_show_names',
      listenPort: 'listen_port',
      volume: 'volume',
      defaultLocale: 'default_locale',
      currency: 'currency',
      venueName: 'venue_name',
      explicitFilter: 'explicit_filter',
      guestsCanQueue: 'guests_can_queue',
      guestsCanSkip: 'guests_can_skip',
    };
    if (body.importMaxBytes != null) ctx.settings.setRaw('import_max_bytes', body.importMaxBytes);
    if (body.importMaxFiles != null) ctx.settings.setRaw('import_max_files', body.importMaxFiles);
    if (body.importAllowNas != null) ctx.settings.setRaw('import_allow_nas', body.importAllowNas);
    for (const [field, key] of Object.entries(map)) {
      if (field in body) ctx.settings.set(key, body[field as keyof typeof body] as Settings[SettingKey]);
    }
    if (body.partyMode && body.joinApproval == null) {
      if (body.partyMode === 'bar') ctx.settings.set('join_approval', 'on');
      if (body.partyMode === 'personal') ctx.settings.set('join_approval', 'off');
    }
    if (body.castAppId != null) ctx.settings.setRaw('cast_app_id', body.castAppId.trim());
    if (body.uploadsRootPath) ctx.settings.setRaw('uploads_root_path', body.uploadsRootPath);
    if (body.radioCountries) {
      const countries = body.radioCountries.map((code) => code.toUpperCase());
      ctx.settings.set('radio_countries', countries);
      const builtin = ctx.db
        .prepare(`SELECT id, config FROM radio_sources WHERE is_builtin = 1 AND type = 'radio_browser'`)
        .all() as { id: number; config: string }[];
      for (const source of builtin) {
        const config = JSON.parse(source.config) as Record<string, unknown>;
        if (typeof config.countrycode !== 'string') continue;
        config.countrycode = countries[0];
        config.countries = countries;
        ctx.db.prepare('UPDATE radio_sources SET config = ? WHERE id = ?').run(JSON.stringify(config), source.id);
      }
    }
    if (body.applyLimitToEvent) ctx.events.applyQueueLimit();
    ctx.hub.broadcast({
      type: 'settings.updated',
      settingsPublic: publicSettings(ctx),
    });
    if (body.volume != null) await ctx.player.setVolume(body.volume);
    if (body.outputDeviceName) await ctx.output.select(body.outputDeviceName);
    if (body.currency) ctx.settings.set('currency', body.currency.toUpperCase());
    ctx.queue.publish();
    const restartRequired = body.listenPort != null || body.httpsEnabled != null;
    return { ...settingsView(ctx), restartRequired };
  });

  app.post('/api/admin/restart', { config: { auth: 'admin' } }, async () => {
    if (process.env.VITEST) return { ok: true, deferred: true };
    ctx.log.info('Hrvatko Jukebox shutting down (reason: admin restart)');
    spawnRestartedHost();
    setTimeout(() => process.exit(0), 300);
    return { ok: true, restarting: true };
  });

  app.post('/api/admin/reset', { config: { auth: 'admin' } }, async (request) => {
    z.object({ confirm: z.literal('RESET') }).parse(request.body);
    for (const [key, value] of Object.entries(SETTING_DEFAULTS)) {
      ctx.settings.set(key as SettingKey, value as Settings[SettingKey]);
    }
    return settingsView(ctx);
  });

  app.get('/api/admin/users', { config: { auth: 'admin' } }, async () => ({
    users: ctx.queue.listUsers().map((user) => ({ ...user, flagged: ctx.names.flagged(user.nickname) })),
  }));

  app.post('/api/admin/users/:id/ban', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    ctx.queue.setBanned(params.id, true);
    ctx.audit.write('admin', 'user.ban', { id: params.id });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/unban', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    ctx.queue.setBanned(params.id, false);
    return { ok: true };
  });

  app.get('/api/admin/users/:id/history', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    return ctx.auth.userHistory(params.id);
  });

  app.post('/api/admin/users/:id/pin', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = z.object({ pin: z.string().regex(/^\d{6}$/) }).parse(request.body);
    ctx.auth.setGuestPin(params.id, body.pin);
    ctx.audit.write('admin', 'user.pin_reset', { id: params.id });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/rename', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = renameUserSchema.parse(request.body);
    const nickname = ctx.auth.changeNickname(params.id, body.nickname);
    ctx.queue.renameUser(params.id, nickname);
    return { ok: true, nickname };
  });

  app.get('/api/admin/banned-names', { config: { auth: 'admin' } }, async () => ({ entries: ctx.names.list() }));
  app.post('/api/admin/banned-names', { config: { auth: 'admin' } }, async (request, reply) => {
    const body = z.object({ kind: z.enum(['exact', 'contains']), pattern: z.string().min(1).max(40) }).parse(request.body);
    return reply.code(201).send(ctx.names.add(body.kind, body.pattern));
  });
  app.delete('/api/admin/banned-names/:id', { config: { auth: 'admin' } }, async (request) => {
    ctx.names.remove(Number((request.params as { id: string }).id));
    return { ok: true };
  });
  app.get('/api/admin/banned-names/export', { config: { auth: 'admin' } }, async (_request, reply) => {
    reply.header('content-type', 'text/plain; charset=utf-8');
    return ctx.names.exportText();
  });
  app.post('/api/admin/banned-names/import', { config: { auth: 'admin' } }, async (request) => {
    const body = z.object({ text: z.string().max(20_000) }).parse(request.body);
    return ctx.names.importText(body.text);
  });

  app.post('/api/admin/users/:id/clear-queue', { config: { auth: 'admin' } }, async (request) => {
    const params = z.object({ id: z.string().min(1) }).parse(request.params);
    ctx.queue.clearUserQueue(params.id);
    return { queue: ctx.queue.list() };
  });

  app.post('/api/admin/party/rotate-token', { config: { auth: 'admin' } }, async () => ({
    joinToken: ctx.queue.rotateJoinToken(),
  }));

  app.post('/api/admin/party/lock', { config: { auth: 'admin' } }, async () => {
    ctx.settings.set('join_locked', true);
    return { joinLocked: true };
  });

  app.post('/api/admin/party/unlock', { config: { auth: 'admin' } }, async () => {
    ctx.settings.set('join_locked', false);
    return { joinLocked: false };
  });

  app.post('/api/admin/party/end', { config: { auth: 'admin' } }, async () => ctx.queue.endParty());

  app.post('/api/admin/party/start', { config: { auth: 'admin' } }, async () => ({
    joinToken: ctx.auth.joinToken(),
  }));

  app.get('/api/admin/qr', { config: { auth: 'admin' } }, async () =>
    ctx.net.qr(ctx.auth.joinToken(), ctx.hostId),
  );

  app.get('/host', { config: { auth: 'localhost' } }, async (_request, reply) => {
    const qr = await ctx.net.qr(ctx.auth.joinToken(), ctx.hostId);
    const users = ctx.queue.listUsers();
    const options = qr.candidates
      .map(
        (item) =>
          `<option value="${escapeHtml(item.address)}"${item.address === qr.chosen ? ' selected' : ''}>${escapeHtml(item.name)} · ${escapeHtml(item.address)}</option>`,
      )
      .join('');
    reply.type('text/html; charset=utf-8');
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hrvatko Jukebox</title>
<style>
  body { margin: 0; background: #1c1917; color: #fef3c7; font-family: ui-sans-serif, system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 32px 20px; }
  h1 { font-size: 2rem; margin: 0 0 8px; }
  .qr { background: white; padding: 12px; width: min(360px, 100%); border-radius: 16px; }
  .qr svg { width: 100%; height: auto; display: block; }
  code { word-break: break-all; }
  p { line-height: 1.45; color: #fde68a; }
</style></head>
<body><main>
  <h1>Hrvatko Jukebox</h1>
  <p>${users.length} people have joined. Ask guests to scan this code on the same Wi‑Fi. Guest Wi‑Fi with device isolation will not work. On Windows, set the network to Private so the firewall allows the phone in.</p>
  <div class="qr">${qr.svg}</div>
  <p><code>${escapeHtml(qr.url)}</code></p>
  <p>On this PC: <code>http://hrvatkojukebox${ctx.settings.get('listen_port') === 80 ? '' : ':' + ctx.settings.get('listen_port')}</code>
  · On the Wi-Fi: <code>http://hrvatkojukebox.local${ctx.settings.get('listen_port') === 80 ? '' : ':' + ctx.settings.get('listen_port')}</code>
  · QR uses the IP so phones always reach it.</p>
  ${ctx.settings.get('listen_port') !== 80 ? '<p>Port 80 was busy, so the jukebox is on the fallback port shown above.</p>' : ''}
  <form method="post" action="/host/ip">
    <label>LAN address <select name="ip">${options || `<option value="127.0.0.1">127.0.0.1</option>`}</select></label>
    <button type="submit">Use this address</button>
  </form>
  <p>Joins are ${ctx.settings.get('join_locked') ? 'locked' : 'open'}.</p>
</main></body></html>`;
  });

  app.post('/host/ip', { config: { auth: 'localhost' } }, async (request, reply) => {
    const body = z.object({ ip: z.string().min(1) }).parse(request.body);
    ctx.settings.set('chosen_lan_ip', body.ip);
    return reply.redirect('/host');
  });
}

function settingsView(ctx: HostContext) {
  const party = currentParty(ctx.db);
  return {
    partyMode: ctx.settings.get('party_mode'),
    perUserLimit: ctx.settings.get('per_user_limit'),
    effectivePerUserLimit: ctx.settings.event('per_user_limit'),
    limitLockedByEvent: Boolean(party?.settings_snapshot),
    allowDuplicates: ctx.settings.get('allow_duplicates'),
    replayCooldownMin: ctx.settings.get('replay_cooldown_min'),
    queueMode: ctx.settings.get('queue_mode'),
    allowGuestUploads: ctx.settings.get('allow_guest_uploads'),
    maxUploadMb: ctx.settings.get('max_upload_mb'),
    maxUploadsPerUser: ctx.settings.get('max_uploads_per_user'),
    guestUploadQuotaMb: ctx.settings.get('guest_upload_quota_mb'),
    autoplayWhenEmpty: ctx.settings.get('autoplay_when_empty'),
    joinLocked: ctx.settings.get('join_locked'),
    outputOnLoss: ctx.settings.get('output_on_loss'),
    onBridgeLost: ctx.settings.get('on_bridge_lost'),
    chosenLanIp: ctx.settings.get('chosen_lan_ip'),
    guestsCanChangeVolume: ctx.settings.get('guests_can_change_volume'),
    radioWeeklyRefetch: ctx.settings.get('radio_weekly_refetch'),
    httpsEnabled: ctx.settings.get('https_enabled'),
    adminLanAccess: ctx.settings.get('admin_lan_access'),
    joinApproval: ctx.settings.get('join_approval'),
    queueSkipEnabled: ctx.settings.get('queue_skip_enabled'),
    queueSkipPriceMinor: ctx.settings.get('queue_skip_price_minor'),
    radioCountries: ctx.settings.get('radio_countries'),
    tvShowNowPlaying: ctx.settings.get('tv_show_now_playing'),
    tvShowQueue: ctx.settings.get('tv_show_queue'),
    tvShowQr: ctx.settings.get('tv_show_qr'),
    tvShowSponsors: ctx.settings.get('tv_show_sponsors'),
    tvShowProducts: ctx.settings.get('tv_show_products'),
    waiterMaxDiscountPct: ctx.settings.get('waiter_max_discount_pct'),
    waitersControlQueue: ctx.settings.get('waiters_control_queue'),
    ordersRequireAccept: ctx.settings.get('orders_require_accept'),
    allowOrderingWithoutTable: ctx.settings.get('allow_ordering_without_table'),
    currency: ctx.settings.get('currency'),
    venueName: ctx.settings.get('venue_name'),
    listenPort: ctx.settings.get('listen_port'),
    volume: ctx.settings.get('volume'),
    outputDeviceName: ctx.settings.get('output_device_name'),
    defaultLocale: ctx.settings.get('default_locale'),
    explicitFilter: ctx.settings.get('explicit_filter'),
    guestsCanQueue: ctx.settings.get('guests_can_queue'),
    guestsCanSkip: ctx.settings.get('guests_can_skip'),
    tvShowNames: ctx.settings.get('tv_show_names'),
    castAppId: ctx.settings.raw('cast_app_id') || '',
    importMaxBytes: Number(ctx.settings.raw('import_max_bytes')) || 2 * 1024 * 1024 * 1024,
    importMaxFiles: Number(ctx.settings.raw('import_max_files')) || 500,
    importAllowNas: (ctx.settings.raw('import_allow_nas') as unknown) === true || ctx.settings.raw('import_allow_nas') === 'true',
    uploadsRoot: ctx.settings.raw('uploads_root_path'),
    dataDir: ctx.paths.dataDir,
    backupsDir: ctx.paths.backupsDir,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}
