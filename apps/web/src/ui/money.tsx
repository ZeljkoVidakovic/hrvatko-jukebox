import { formatMinor } from '@hrvatko-jukebox/shared';

export function Money({ minor, currency, locale = 'en' }: { minor: number; currency: string; locale?: string }) {
  return <span className="tabular-nums">{formatMinor(minor, currency, locale)}</span>;
}
