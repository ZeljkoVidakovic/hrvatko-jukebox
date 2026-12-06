import { useSyncExternalStore } from 'react';
import { catalogText, PARTY_LANGS, type PartyLang } from './catalogs';
import { messages, type MessageKey } from './messages';

const STORAGE_KEY = 'hj.lang';
export type Language = PartyLang | 'en-XA';
let language: Language = readLanguage();
const listeners = new Set<() => void>();

function readLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en-XA' || (PARTY_LANGS as readonly string[]).includes(stored ?? '')) return stored as Language;
  } catch {
    /* localStorage can be blocked */
  }
  return 'en';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const PSEUDO: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' };

function pseudo(text: string): string {
  return `[${text.replace(/[aeiouAEIOU]/g, (ch) => PSEUDO[ch] ?? ch)}]`;
}

export function useI18n(): {
  lang: Language;
  setLang: (next: Language) => void;
  t: (key: MessageKey | string, vars?: Record<string, string | number>) => string;
} {
  const lang = useSyncExternalStore(subscribe, () => language);
  return {
    lang,
    setLang(next) {
      language = next;
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        /* ignore */
      }
      document.documentElement.lang = next === 'en-XA' ? 'en' : next;
      for (const listener of listeners) listener();
    },
    t(key, vars) {
      const base = messages[lang as 'en' | 'hr'] ?? messages.en;
      let text = key.includes('.') ? (catalogText(lang, key) ?? key) : (base[key as MessageKey] ?? messages.en[key as MessageKey] ?? key);
      if (lang === 'en-XA') text = pseudo(catalogText('en', key) ?? messages.en[key as MessageKey] ?? text);
      if (!vars) return text;
      for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
      return text;
    },
  };
}

const LABELS: Record<PartyLang, string> = {
  en: 'English',
  hr: 'Hrvatski',
  fr: 'Français',
  de: 'Deutsch',
  pl: 'Polski',
};

export function LanguageToggle() {
  const { lang, setLang, t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-xs text-amber-100/70">
      {t('language')}
      <select
        className="min-h-12 rounded bg-stone-900 px-2 py-1 text-amber-50"
        value={lang === 'en-XA' ? 'en' : lang}
        onChange={(event) => setLang(event.target.value as PartyLang)}
      >
        {PARTY_LANGS.map((code) => (
          <option key={code} value={code}>
            {LABELS[code]}
          </option>
        ))}
      </select>
    </label>
  );
}
