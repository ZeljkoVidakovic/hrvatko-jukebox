/** Venue-local clock parts. Monday is bit 0. */
export interface ClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

export function clockInZone(now: number, timeZone: string): ClockParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const weekdayName = pick('weekday');
  const map: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    hour: Number(pick('hour')),
    minute: Number(pick('minute')),
    weekday: map[weekdayName] ?? 0,
  };
}

export function minutesOfDay(hour: number, minute: number): number {
  return hour * 60 + minute;
}

export function parseHm(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function inWindow(input: {
  now: number;
  timeZone: string;
  startsAt?: number | null;
  endsAt?: number | null;
  daysMask?: number | null;
  timeFrom?: string | null;
  timeTo?: string | null;
}): boolean {
  if (input.startsAt && input.now < input.startsAt) return false;
  if (input.endsAt && input.now > input.endsAt) return false;
  const clock = clockInZone(input.now, input.timeZone);
  const mask = input.daysMask ?? 127;
  if ((mask & (1 << clock.weekday)) === 0) return false;
  const from = parseHm(input.timeFrom);
  const to = parseHm(input.timeTo);
  if (from == null || to == null) return true;
  const minute = minutesOfDay(clock.hour, clock.minute);
  if (from <= to) return minute >= from && minute < to;
  return minute >= from || minute < to;
}

export interface Priced {
  price_minor: number;
  promo_price_minor: number | null;
  promo_starts_at?: number | null;
  promo_ends_at?: number | null;
  promo_days_mask?: number | null;
  promo_time_from?: string | null;
  promo_time_to?: string | null;
  featured?: number;
  featured_until?: number | null;
}

export function effectivePrice(product: Priced, now: number, timeZone: string): { priceMinor: number; promo: boolean } {
  if (product.promo_price_minor == null) return { priceMinor: product.price_minor, promo: false };
  const active = inWindow({
    now,
    timeZone,
    startsAt: product.promo_starts_at,
    endsAt: product.promo_ends_at,
    daysMask: product.promo_days_mask,
    timeFrom: product.promo_time_from,
    timeTo: product.promo_time_to,
  });
  if (!active) return { priceMinor: product.price_minor, promo: false };
  return { priceMinor: product.promo_price_minor, promo: true };
}

export function featuredNow(product: Priced, now: number): boolean {
  if (product.featured !== 1) return false;
  if (product.featured_until && now > product.featured_until) return false;
  return true;
}
