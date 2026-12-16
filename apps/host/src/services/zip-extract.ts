import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;

export class ZipSlipError extends Error {
  constructor() {
    super('ZIP_SLIP');
    this.name = 'ZipSlipError';
  }
}

export function extractZip(buffer: Buffer, destDir: string): { files: string[]; skipped: string[] } {
  const dest = path.resolve(destDir);
  fs.mkdirSync(dest, { recursive: true });
  const eocd = findEocd(buffer);
  const files: string[] = [];
  const skipped: string[] = [];
  let offset = eocd.cdOffset;
  for (let i = 0; i < eocd.entries; i += 1) {
    if (buffer.readUInt32LE(offset) !== SIG_CEN) throw new Error('Invalid zip central directory');
    const method = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOff = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString('utf8').replace(/\\/g, '/');
    offset += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/')) continue;
    const target = path.resolve(dest, name);
    if (target !== dest && !target.startsWith(dest + path.sep)) throw new ZipSlipError();
    if (buffer.readUInt16LE(localOff + 26) !== nameLen) {
      skipped.push(name);
      continue;
    }
    const locExtra = buffer.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + nameLen + locExtra;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    try {
      if (method === 0) data = compressed;
      else if (method === 8) data = inflateRawSync(compressed);
      else {
        skipped.push(name);
        continue;
      }
    } catch {
      skipped.push(name);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    files.push(target);
  }
  return { files, skipped };
}

function findEocd(buffer: Buffer): { cdOffset: number; entries: number } {
  const maxComment = Math.min(buffer.length - 22, 0xffff);
  for (let i = 0; i <= maxComment; i += 1) {
    const pos = buffer.length - 22 - i;
    if (pos < 0) break;
    if (buffer.readUInt32LE(pos) !== SIG_EOCD) continue;
    return {
      entries: buffer.readUInt16LE(pos + 10),
      cdOffset: buffer.readUInt32LE(pos + 16),
    };
  }
  throw new Error('Invalid zip');
}
