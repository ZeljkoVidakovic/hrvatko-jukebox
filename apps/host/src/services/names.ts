const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitiseName(input: string, maxLength: number): string {
  const cleaned = input
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _. -]/gu, '_')
    .replace(/ +/g, ' ')
    .replace(/^[\s.]+/g, '')
    .trim()
    .replace(/[ .]+$/g, '');
  let name = cleaned.slice(0, maxLength).replace(/[ .]+$/g, '').replace(/^[\s.]+/g, '');
  if (!name || name.toLowerCase() === 'tmp') name = 'Guest';
  if (RESERVED.test(name)) name = `${name}_`.slice(0, maxLength);
  return name;
}

export function sanitiseFileName(original: string): string {
  const ext = pathExt(original);
  const base = sanitiseName(original.slice(0, original.length - ext.length) || 'track', 120 - ext.length);
  return `${base}${ext}`;
}

function pathExt(name: string): string {
  const match = /\.[A-Za-z0-9]{1,5}$/.exec(name);
  return match ? match[0].toLowerCase() : '';
}

export function assertFreeDisk(freeBytes: number): void {
  if (freeBytes < 1024 * 1024 * 1024) {
    const error = new Error('DISK_SPACE');
    throw error;
  }
}
