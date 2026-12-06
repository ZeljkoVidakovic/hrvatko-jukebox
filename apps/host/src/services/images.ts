import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../http/errors.js';

export type ImageKind = 'jpeg' | 'png' | 'webp';

export function sniffImage(bytes: Buffer): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'webp';
  }
  return null;
}

export async function toWebp(bytes: Buffer, width: number, height: number, maxBytes?: number): Promise<Buffer> {
  if (!sniffImage(bytes)) throw new HttpError(400, 'VALIDATION', 'Image must be a jpeg, png, or webp file');
  if (bytes.includes(Buffer.from('ANIM')) || bytes.includes(Buffer.from('acTL'))) {
    throw new HttpError(400, 'VALIDATION', 'Animated images are not allowed');
  }
  const sharp = (await import('sharp')).default;
  let quality = 80;
  let output = await sharp(bytes, { animated: false, pages: 1 })
    .rotate()
    .resize(width, height, { fit: 'cover' })
    .webp({ quality })
    .toBuffer();
  while (maxBytes && output.length > maxBytes && quality > 40) {
    quality -= 10;
    output = await sharp(bytes, { animated: false, pages: 1 })
      .rotate()
      .resize(width, height, { fit: 'cover' })
      .webp({ quality })
      .toBuffer();
  }
  if (maxBytes && output.length > maxBytes) {
    throw new HttpError(400, 'VALIDATION', 'Image is still too large after compression');
  }
  return output;
}

export async function storeImage(dir: string, bytes: Buffer, width: number, height: number, maxBytes?: number): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const webp = await toWebp(bytes, width, height, maxBytes);
  const hash = createHash('sha256').update(webp).digest('hex').slice(0, 16);
  const name = `${hash}.webp`;
  fs.writeFileSync(path.join(dir, name), webp);
  if (width > 200) {
    const thumb = await toWebp(bytes, 200, 200);
    fs.writeFileSync(path.join(dir, `${hash}_thumb.webp`), thumb);
  }
  return name;
}
