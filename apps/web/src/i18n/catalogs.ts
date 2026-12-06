import enCommon from './locales/en/common.json';
import enJukebox from './locales/en/jukebox.json';
import enStaff from './locales/en/staff.json';
import enBar from './locales/en/bar.json';
import enErrors from './locales/en/errors.json';
import enReports from './locales/en/reports.json';
import hrCommon from './locales/hr/common.json';
import hrJukebox from './locales/hr/jukebox.json';
import hrStaff from './locales/hr/staff.json';
import hrBar from './locales/hr/bar.json';
import hrErrors from './locales/hr/errors.json';
import hrReports from './locales/hr/reports.json';
import frCommon from './locales/fr/common.json';
import frJukebox from './locales/fr/jukebox.json';
import frStaff from './locales/fr/staff.json';
import frBar from './locales/fr/bar.json';
import frErrors from './locales/fr/errors.json';
import frReports from './locales/fr/reports.json';
import deCommon from './locales/de/common.json';
import deJukebox from './locales/de/jukebox.json';
import deStaff from './locales/de/staff.json';
import deBar from './locales/de/bar.json';
import deErrors from './locales/de/errors.json';
import deReports from './locales/de/reports.json';
import plCommon from './locales/pl/common.json';
import plJukebox from './locales/pl/jukebox.json';
import plStaff from './locales/pl/staff.json';
import plBar from './locales/pl/bar.json';
import plErrors from './locales/pl/errors.json';
import plReports from './locales/pl/reports.json';

export const PARTY_LANGS = ['en', 'hr', 'fr', 'de', 'pl'] as const;
export type PartyLang = (typeof PARTY_LANGS)[number];

type Namespace = 'common' | 'jukebox' | 'staff' | 'bar' | 'errors' | 'reports';
type Catalog = Record<Namespace, Record<string, string>>;

export const catalogs: Record<PartyLang, Catalog> = {
  en: { common: enCommon, jukebox: enJukebox, staff: enStaff, bar: enBar, errors: enErrors, reports: enReports },
  hr: { common: hrCommon, jukebox: hrJukebox, staff: hrStaff, bar: hrBar, errors: hrErrors, reports: hrReports },
  fr: { common: frCommon, jukebox: frJukebox, staff: frStaff, bar: frBar, errors: frErrors, reports: frReports },
  de: { common: deCommon, jukebox: deJukebox, staff: deStaff, bar: deBar, errors: deErrors, reports: deReports },
  pl: { common: plCommon, jukebox: plJukebox, staff: plStaff, bar: plBar, errors: plErrors, reports: plReports },
};

export function catalogText(lang: string, key: string): string | undefined {
  const [namespace, name] = key.split('.') as [Namespace, string];
  const table = catalogs[lang as PartyLang] ?? catalogs.en;
  return table[namespace]?.[name] ?? catalogs.en[namespace]?.[name];
}
