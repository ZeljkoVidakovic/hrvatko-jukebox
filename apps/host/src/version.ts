import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let cached: string | null = null;

/**
 * The host's own version, read from apps/host/package.json next to src/ or dist/.
 * It does not depend on the working directory or npm_package_version, so the
 * packaged Windows build (started by wscript from the install folder) reports
 * the real version too.
 */
export function hostVersion(): string {
  if (cached) return cached;
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    path.resolve(here, '..', 'package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.version && (pkg.name === '@hrvatko-jukebox/host' || pkg.name === 'hrvatko-jukebox')) {
        cached = pkg.version;
        return cached;
      }
    } catch {
      /* try the next candidate */
    }
  }
  cached = '0.0.0';
  return cached;
}
