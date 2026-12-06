import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../http/errors.js';

/** Noto Sans is vendored. Do not download it at runtime. */
export function notoPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, '../../assets/fonts/NotoSans-Regular.ttf');
  if (!fs.existsSync(candidate)) {
    throw new HttpError(500, 'FONT_MISSING', 'Noto Sans Regular is not in apps/host/assets/fonts');
  }
  return candidate;
}
