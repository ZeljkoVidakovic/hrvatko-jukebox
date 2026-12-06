import { z } from 'zod';

export const LOCALES = ['en', 'hr', 'fr', 'de', 'pl'] as const;
export type Locale = (typeof LOCALES)[number];

export const i18nMapSchema = z.object({
  en: z.string().optional(),
  hr: z.string().optional(),
  fr: z.string().optional(),
  de: z.string().optional(),
  pl: z.string().optional(),
});

export type I18nMap = z.infer<typeof i18nMapSchema>;

export const staffLoginSchema = z.object({
  staffId: z.string().min(1),
  secret: z.string().min(1).max(200),
  deviceLabel: z.string().max(80).optional(),
});

export const staffCreateSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  role: z.enum(['admin', 'waiter']),
  secret: z.string().min(4).max(200),
});

export const staffPatchSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  role: z.enum(['admin', 'waiter']).optional(),
  active: z.boolean().optional(),
});

export const reasonSchema = z.object({
  reason: z.string().trim().max(200).optional(),
});

export const banSchema = z.object({
  reason: z.string().trim().min(1).max(200),
  until: z.number().int().positive().optional(),
  venueWide: z.boolean().optional(),
});

export const sourcesPutSchema = z.object({
  mode: z.enum(['all', 'allowlist']),
  allowGuestUploads: z.boolean(),
  allowlist: z.array(
    z.object({
      rootId: z.number().int().positive(),
      relDir: z.string().max(400),
    }),
  ),
});

export const eventCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  mode: z.enum(['jukebox', 'bar', 'both']),
  modules: z
    .object({
      jukebox: z.boolean().optional(),
      ordering: z.boolean().optional(),
      tokens: z.boolean().optional(),
      sponsors: z.boolean().optional(),
    })
    .optional(),
  copyFromEventId: z.string().min(1).optional(),
});

export const eventPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  notes: z.string().max(2000).optional(),
  modules: eventCreateSchema.shape.modules,
});

export const closeEventSchema = z.object({
  force: z.boolean().optional(),
  reason: z.string().max(200).optional(),
});

export const venuePutSchema = z.object({
  venueName: z.string().trim().min(1).max(80),
  currency: z.string().length(3),
  defaultLocale: z.enum(LOCALES),
  reportLocale: z.enum(LOCALES),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  timezone: z.string().min(1).max(80),
  baseUrlOverride: z.string().max(200).nullable().optional(),
  languagesEnabled: z.array(z.enum(LOCALES)).min(1),
});

export const tokenPurchaseSchema = z.object({
  packId: z.number().int().positive().optional(),
  qty: z.number().int().min(1).max(100).optional(),
});

export const tokenApproveSchema = z.object({
  settlement: z.enum(['cash', 'tab', 'iou']),
});

export const tokenAdjustSchema = z.object({
  delta: z.number().int().min(-1000).max(1000),
  reason: z.enum(['grant', 'adjust']),
  note: z.string().trim().min(1).max(200),
});

export const tokenConfigSchema = z.object({
  priceMinor: z.number().int().min(0).max(1_000_000),
  paidPriority: z.enum(['none', 'bump']),
  maxPaidPending: z.number().int().min(1).max(50),
  unspentTokensAtEnd: z.enum(['expire', 'refund_to_tab', 'carry_over']),
  requestTtlMin: z.number().int().min(1).max(240),
  packs: z.array(
    z.object({
      id: z.number().int().positive().optional(),
      name: i18nMapSchema,
      tokens: z.number().int().min(1).max(1000),
      priceMinor: z.number().int().min(0).max(10_000_000),
      active: z.boolean(),
      sort: z.number().int().min(0).max(1000),
    }),
  ),
});

export const paymentSchema = z.object({
  amountMinor: z.number().int().positive(),
  method: z.enum(['cash', 'card', 'other']),
  forUserId: z.string().min(1).optional(),
  externalReceiptNo: z.string().max(80).optional(),
  note: z.string().max(200).optional(),
});

export const manualChargeSchema = z.object({
  kind: z.enum(['manual', 'discount', 'tip']),
  description: z.string().trim().min(1).max(120),
  amountMinor: z.number().int(),
});

export const orderSchema = z.object({
  tableSessionId: z.number().int().positive().optional(),
  note: z.string().max(200).optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().int().min(1).max(20),
        note: z.string().max(120).optional(),
      }),
    )
    .min(1)
    .max(30),
});

export const adhocTableSchema = z.object({
  name: z.string().trim().min(1).max(40),
  seats: z.number().int().min(1).max(50).optional(),
});

export const openTableSchema = z.object({
  tableId: z.number().int().positive().optional(),
  qrToken: z.string().min(1).optional(),
});

export const messageSchema = z.object({
  kind: z.enum(['text', 'call_waiter', 'request_bill', 'water', 'music_problem', 'other']).optional(),
  body: z.string().trim().min(1).max(500),
});

export const announcementSchema = z.object({
  text: i18nMapSchema,
  expiresAt: z.number().int().positive().optional(),
});

export function pickI18n(map: I18nMap | null | undefined, locale: string, fallbackLocale = 'en'): string {
  if (!map) return '';
  const order = [locale, fallbackLocale, 'en', 'hr', 'fr', 'de', 'pl'];
  for (const key of order) {
    const value = map[key as Locale];
    if (value && value.trim()) return value;
  }
  const first = Object.values(map).find((value) => value && value.trim());
  return first ?? '';
}
