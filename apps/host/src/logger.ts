import fs from 'node:fs';
import path from 'node:path';

export interface Logger {
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP = 3;

export function createLogger(logDir: string | null, quiet = false): Logger {
  function rotate(file: string): void {
    try {
      const stat = fs.statSync(file);
      if (stat.size < MAX_BYTES) return;
      for (let i = KEEP; i >= 1; i -= 1) {
        const src = i === 1 ? file : `${file}.${i - 1}`;
        const dest = `${file}.${i}`;
        if (fs.existsSync(src)) fs.renameSync(src, dest);
      }
    } catch {
      /* first write */
    }
  }

  function write(level: string, msg: string, extra?: unknown): void {
    const line = JSON.stringify({
      t: new Date().toISOString(),
      level,
      msg,
      ...(extra === undefined ? {} : { extra: safe(extra) }),
    });
    if (!quiet) {
      const sink = level === 'error' ? console.error : console.log;
      sink(line);
    }
    if (!logDir) return;
    fs.mkdirSync(logDir, { recursive: true });
    const file = path.join(logDir, 'host.log');
    rotate(file);
    fs.appendFileSync(file, `${line}\n`);
  }

  return {
    info: (msg, extra) => write('info', msg, extra),
    warn: (msg, extra) => write('warn', msg, extra),
    error: (msg, extra) => write('error', msg, extra),
  };
}

function safe(extra: unknown): unknown {
  if (extra instanceof Error) return { name: extra.name, message: extra.message };
  try {
    return JSON.parse(JSON.stringify(extra));
  } catch {
    return String(extra);
  }
}
