import { z } from 'zod';

export const helloResponseSchema = z.object({
  hostId: z.string().min(1),
  name: z.string(),
  version: z.string(),
  partyMode: z.enum(['personal', 'party', 'bar']),
  joinLocked: z.boolean(),
  setupRequired: z.boolean(),
  guestsCanQueue: z.boolean().optional(),
  tokensEnabled: z.boolean().optional(),
  onHost: z.boolean().optional(),
  requireQrToJoin: z.boolean().optional(),
  trustThisPc: z.boolean().optional(),
  hasExistingData: z.boolean().optional(),
  theme: z.enum(['amber', 'ocean', 'forest', 'light']).optional(),
  listenPort: z.number().int().optional(),
  pcUrl: z.string().optional(),
  mdnsUrl: z.string().optional(),
  adminUsername: z.string().optional(),
});

export const joinBodySchema = z.object({
  joinToken: z.string().min(1),
  nickname: z.string().trim().min(1).max(24),
});

export const nicknameBodySchema = z.object({
  nickname: z.string().trim().min(1).max(24),
});

export const loginBodySchema = z.object({
  username: z.string().trim().min(1).max(24).optional(),
  password: z.string().min(1).max(200),
});

export const autoLoginBodySchema = z.object({
  code: z.string().min(8).max(200),
});

export const passwordChangeSchema = z.object({
  old: z.string().min(1),
  new: z.string().min(8).max(200),
});

export const setupBodySchema = z.object({
  username: z.string().trim().min(1).max(24).optional(),
  password: z.string().min(8).max(200),
  passwordAgain: z.string().min(8).max(200).optional(),
  musicPath: z.string().min(1).optional(),
  partyMode: z.enum(['personal', 'party', 'bar']).optional(),
  venueName: z.string().trim().min(1).max(80).optional(),
  startFresh: z.boolean().optional(),
});

export const addQueueBodySchema = z.object({
  trackId: z.number().int().positive(),
});

export const adminAddQueueBodySchema = z.object({
  trackIds: z.array(z.number().int().positive()).min(1).max(200),
  position: z.enum(['end', 'next']).default('end'),
});

export const moveQueueBodySchema = z.object({
  afterItemId: z.number().int().positive().nullable(),
});

export const seekBodySchema = z.object({
  positionMs: z.number().int().min(0),
});

export const volumeBodySchema = z.object({
  volume: z.number().min(0).max(100),
});

export const muteBodySchema = z.object({
  muted: z.boolean(),
});

export const nudgeBodySchema = z.object({
  deltaMs: z.number().int().min(-60_000).max(60_000),
});

export const outputSelectSchema = z.object({
  name: z.string().min(1),
});

export const outputModeSchema = z.object({
  mode: z.enum(['host', 'bridge', 'clients']),
});

export const rootBodySchema = z.object({
  path: z.string().min(1),
  label: z.string().max(80).optional(),
});

export const libraryMoveSchema = z.object({
  trackIds: z.array(z.number().int().positive()).min(1).max(200),
  destRootId: z.number().int().positive(),
  destDir: z.string().max(400).optional().default(''),
});

export const libraryMergeSchema = z.object({
  rootId: z.number().int().positive(),
  fromDir: z.string().min(1).max(400),
  toDir: z.string().min(1).max(400),
});

export const libraryDeleteSchema = z.object({
  trackIds: z.array(z.number().int().positive()).min(1).max(200),
});

export const settingsPatchSchema = z
  .object({
    partyMode: z.enum(['personal', 'party', 'bar']).optional(),
    applyLimitToEvent: z.boolean().optional(),
    perUserLimit: z.number().int().min(0).max(100).nullable().optional(),
    allowDuplicates: z.boolean().optional(),
    replayCooldownMin: z.number().int().min(0).max(24 * 60).optional(),
    queueMode: z.enum(['fifo', 'fair']).optional(),
    allowGuestUploads: z.boolean().optional(),
    maxUploadMb: z.number().int().min(1).max(2048).optional(),
    maxUploadsPerUser: z.number().int().min(1).max(100000).nullable().optional(),
    guestUploadQuotaMb: z.number().int().min(1).max(100000).optional(),
    uploadsRootPath: z.string().min(1).optional(),
    autoplayWhenEmpty: z.enum(['off', 'shuffle_library', 'radio']).optional(),
    importMaxBytes: z.number().int().min(1_000_000).max(20 * 1024 * 1024 * 1024).optional(),
    importMaxFiles: z.number().int().min(1).max(10_000).optional(),
    importAllowNas: z.boolean().optional(),
    joinLocked: z.boolean().optional(),
    adminLanAccess: z.boolean().optional(),
    outputOnLoss: z.enum(['wait', 'default']).optional(),
    onBridgeLost: z.enum(['pause', 'host']).optional(),
    bridgeLostTimeoutS: z.number().int().min(5).max(600).optional(),
    bridgeResumeWindowMin: z.number().int().min(1).max(120).optional(),
    radioAutoReturn: z.enum(['off', 'queue_len']).optional(),
    radioAutoReturnN: z.number().int().min(1).max(100).optional(),
    radioWeeklyRefetch: z.boolean().optional(),
    httpsEnabled: z.boolean().optional(),
    chosenLanIp: z.string().nullable().optional(),
    guestsCanChangeVolume: z.boolean().optional(),
    joinApproval: z.enum(['off', 'on']).optional(),
    autoApproveReturningMinutes: z.number().int().min(0).max(7 * 24 * 60).optional(),
    waitersCanApproveTokens: z.boolean().optional(),
    waitersCanGrantTokens: z.boolean().optional(),
    waitersControlQueue: z.boolean().optional(),
    waiterMaxDiscountPct: z.number().int().min(0).max(100).optional(),
    kickRemovesQueue: z.boolean().optional(),
    tableOpenRequiresStaff: z.boolean().optional(),
    guestCanCreateTables: z.boolean().optional(),
    ordersRequireAccept: z.boolean().optional(),
    allowOrderingWithoutTable: z.boolean().optional(),
    tableTabVisibility: z.enum(['all', 'own_only']).optional(),
    enforceSeats: z.boolean().optional(),
    hideSoldOut: z.boolean().optional(),
    tabCreditLimitMinor: z.number().int().min(0).nullable().optional(),
    escalateOrderAfterMin: z.number().int().min(1).max(120).optional(),
    escalateJoinAfterMin: z.number().int().min(1).max(120).optional(),
    escalateBillAfterMin: z.number().int().min(1).max(120).optional(),
    messageMaxLen: z.number().int().min(40).max(2000).optional(),
    sponsorRotationSeconds: z.number().int().min(3).max(120).optional(),
    retentionDays: z.number().int().min(1).max(3650).optional(),
    ledgerHashChain: z.boolean().optional(),
    queueSkipEnabled: z.boolean().optional(),
    queueSkipPriceMinor: z.number().int().min(0).max(1_000_000_00).optional(),
    radioCountries: z.array(z.string().regex(/^[A-Za-z]{2}$/)).min(1).max(20).optional(),
    tvShowNowPlaying: z.boolean().optional(),
    tvShowQueue: z.boolean().optional(),
    tvShowQr: z.boolean().optional(),
    tvShowSponsors: z.boolean().optional(),
    tvShowProducts: z.boolean().optional(),
    tvShowNames: z.boolean().optional(),
    listenPort: z.number().int().min(1).max(65535).optional(),
    castAppId: z.string().max(32).optional(),
    volume: z.number().int().min(0).max(100).optional(),
    outputDeviceName: z.string().min(1).max(200).optional(),
    defaultLocale: z.enum(['en', 'hr', 'fr', 'de', 'pl']).optional(),
    currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
    venueName: z.string().trim().min(1).max(80).optional(),
    explicitFilter: z.boolean().optional(),
    guestsCanQueue: z.boolean().optional(),
    guestsCanSkip: z.boolean().optional(),
    trustThisPc: z.boolean().optional(),
    requireQrToJoin: z.boolean().optional(),
    theme: z.enum(['amber', 'ocean', 'forest', 'light']).optional(),
  })
  .strict();

export const renameUserSchema = z.object({
  nickname: z.string().trim().min(1).max(24),
});

export const bridgeClaimSchema = z.object({
  deviceName: z.string().trim().min(1).max(80),
  force: z.boolean().optional(),
  platform: z.enum(['android-native', 'browser']).optional(),
});

export const radioSourceBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['radio_browser', 'm3u', 'pls', 'json', 'manual']),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const radioSourcePatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const manualStationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  streamUrl: z.string().trim().min(1),
  iconUrl: z.string().trim().optional(),
  tags: z.string().trim().optional(),
});

export const playStationSchema = z.object({
  stationId: z.number().int().positive(),
});

export const renameFolderSchema = z.object({
  folderName: z.string().trim().min(1).max(40),
});

export const searchQuerySchema = z.object({
  q: z.string().optional().default(''),
  limit: z.coerce.number().int().min(1).max(100).optional().default(40),
  offset: z.coerce.number().int().min(0).optional().default(0),
});
