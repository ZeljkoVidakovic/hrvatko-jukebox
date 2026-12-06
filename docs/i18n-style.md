# i18n style

English JSON in `apps/web/src/i18n/locales/en/` is the source. Croatian, French, German, and Polish copies must have the same keys and the same `{placeholders}`.

The original jukebox screens still use `apps/web/src/i18n/messages.ts` for `en` and `hr`. French, German, and Polish fall back to English for those older strings. Party and staff screens use the JSON catalogs via `t('namespace.key')`.

`pnpm i18n:check` fails when a key is missing, extra, has different placeholders, or is not used as a literal in `apps/web/src`.

`en-XA` is a pseudo-locale. Set `localStorage.hj.lang` to `en-XA` to stretch vowels. It is not in the language picker.

Do not add a key you do not render. Do not machine-translate and then claim it was reviewed. See `docs/TRANSLATION_REVIEW.md`.
