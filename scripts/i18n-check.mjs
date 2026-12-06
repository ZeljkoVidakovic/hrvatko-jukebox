import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const localeRoot = path.join(root, 'apps/web/src/i18n/locales');
const sourceRoot = path.join(root, 'apps/web/src');
const locales = ['en', 'hr', 'fr', 'de', 'pl'];
const namespaces = ['common', 'jukebox', 'staff', 'bar', 'errors', 'reports'];

function read(locale, namespace) {
  return JSON.parse(fs.readFileSync(path.join(localeRoot, locale, `${namespace}.json`), 'utf8'));
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      if (name === 'locales') continue;
      walk(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(name)) out.push(fs.readFileSync(full, 'utf8'));
  }
  return out;
}

const source = walk(sourceRoot).join('\n');
const english = {};
const problems = [];
for (const namespace of namespaces) english[namespace] = read('en', namespace);

for (const locale of locales) {
  for (const namespace of namespaces) {
    const table = read(locale, namespace);
    const base = english[namespace];
    for (const key of Object.keys(base)) {
      if (!(key in table)) problems.push(`${locale}/${namespace}.json missing ${key}`);
      const placeholders = (String(base[key]).match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort().join(',');
      const other = (String(table[key] ?? '').match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort().join(',');
      if (placeholders !== other) problems.push(`${locale} ${namespace}.${key} placeholders differ`);
    }
    for (const key of Object.keys(table)) {
      if (!(key in base)) problems.push(`${locale}/${namespace}.json extra ${key}`);
      const literal = `${namespace}.${key}`;
      if (locale === 'en' && !source.includes(`'${literal}'`) && !source.includes(`"${literal}"`)) {
        problems.push(`unused ${literal}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`i18n ok (${locales.length} locales, ${namespaces.length} namespaces)`);
