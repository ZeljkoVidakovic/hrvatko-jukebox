import { useSyncExternalStore } from 'react';
import { messages, type Language, type MessageKey } from './messages';

const STORAGE_KEY = 'hj.lang';
let language: Language = readLanguage();
const listeners = new Set<() => void>();

function readLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'hr' || stored === 'en') return stored;
  } catch {
    /* localStorage can be blocked */
  }
  return 'en';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useI18n(): {
  lang: Language;
  setLang: (next: Language) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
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
      for (const listener of listeners) listener();
    },
    t(key, vars) {
      let text: string = messages[lang][key];
      if (!vars) return text;
      for (const [name, value] of Object.entries(vars)) {
        text = text.replaceAll(`{${name}}`, String(value));
      }
      return text;
    },
  };
}

export function LanguageToggle() {
  const { lang, setLang, t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-xs text-amber-100/70">
      {t('language')}
      <select
        className="rounded bg-stone-900 px-2 py-1 text-amber-50"
        value={lang}
        onChange={(event) => setLang(event.target.value as Language)}
      >
        <option value="en">English</option>
        <option value="hr">Hrvatski</option>
      </select>
    </label>
  );
}
