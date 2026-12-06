import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from 'music-metadata';

export interface TrackTags {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNo: number | null;
  discNo: number | null;
  year: number | null;
  genre: string;
  durationMs: number | null;
  codec: string | null;
  bitrate: number | null;
  picture: Buffer | null;
}

const COVER_NAMES = ['cover.jpg', 'folder.jpg', 'front.jpg', 'cover.png', 'folder.png'];

export async function readTags(
  file: string,
  fallback: { title: string; artist: string },
): Promise<TrackTags> {
  const parsed = await parseFile(file, { skipPostHeaders: true, duration: true });
  const common = parsed.common;
  const format = parsed.format;
  const picture = embeddedPicture(common.picture) ?? readFolderCover(file);
  const durationMs =
    typeof format.duration === 'number' && Number.isFinite(format.duration)
      ? Math.round(format.duration * 1000)
      : null;
  const bitrate =
    typeof format.bitrate === 'number' && Number.isFinite(format.bitrate)
      ? Math.round(format.bitrate / 1000)
      : null;
  return {
    title: common.title?.trim() || fallback.title,
    artist: common.artist?.trim() || fallback.artist,
    album: common.album?.trim() || '',
    albumArtist: common.albumArtist?.trim() || '',
    trackNo: typeof common.trackNumber === 'number' ? common.trackNumber : null,
    discNo: typeof common.discNumber === 'number' ? common.discNumber : null,
    year: typeof common.year === 'number' ? common.year : null,
    genre: common.genres?.[0]?.trim() || '',
    durationMs,
    codec: format.codec || format.container || null,
    bitrate,
    picture,
  };
}

function embeddedPicture(pictures: { type?: string; data?: Uint8Array }[] | undefined): Buffer | null {
  if (!pictures?.length) return null;
  const front = pictures.find((pic) => /front/i.test(pic.type ?? '')) ?? pictures[0];
  return front?.data?.byteLength ? Buffer.from(front.data) : null;
}

function readFolderCover(file: string): Buffer | null {
  const dir = path.dirname(file);
  for (const name of COVER_NAMES) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return fs.readFileSync(candidate);
    }
  }
  return null;
}

export function artHash(bytes: Buffer): string {
  return createHash('sha1').update(bytes).digest('hex');
}

export function imageMime(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF') return 'image/webp';
  return 'application/octet-stream';
}
