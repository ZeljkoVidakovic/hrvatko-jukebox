/** Minor-unit money helpers. Prices stay integers; display goes through Intl. */

export function currencyDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ??
      2
    );
  } catch {
    return 2;
  }
}

export function formatMinor(minor: number, currency: string, locale: string): string {
  const digits = currencyDigits(currency);
  const value = minor / 10 ** digits;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).format(value);
}

/** Half-up to the minor unit. Used for percentage discounts. */
export function percentOfMinor(amountMinor: number, percent: number): number {
  const sign = amountMinor < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(amountMinor) * percent) / 100);
}

function channel(hex: string, start: number): number {
  return Number.parseInt(hex.slice(start, start + 2), 16) / 255;
}

function linear(value: number): number {
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = linear(channel(clean, 0));
  const g = linear(channel(clean, 2));
  const b = linear(channel(clean, 4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/** Accent must be readable as a fill with either white or black text (WCAG AA). */
export function accentAcceptable(hex: string): boolean {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return false;
  return contrastRatio('#ffffff', hex) >= 4.5 || contrastRatio('#000000', hex) >= 4.5;
}
