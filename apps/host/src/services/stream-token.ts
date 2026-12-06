import { createHmac, timingSafeEqual } from 'node:crypto';
import { STREAM_TOKEN_MS } from '@hrvatko-jukebox/shared';
import type { SettingsService } from './settings.js';

export class StreamTokens {
  constructor(private readonly settings: SettingsService) {}

  private secret(): string {
    const current = this.settings.raw('stream_secret');
    if (current) return current;
    const created = crypto.randomUUID();
    this.settings.setRaw('stream_secret', created);
    return created;
  }

  sign(trackId: number, userId: string, ttlMs = STREAM_TOKEN_MS): { token: string; expiresAt: number } {
    const expiresAt = Date.now() + ttlMs;
    const payload = `${trackId}.${userId}.${expiresAt}`;
    const mac = createHmac('sha256', this.secret()).update(payload).digest('base64url');
    return { token: `${payload}.${mac}`, expiresAt };
  }

  verify(token: string, trackId: number): { userId: string } | null {
    const parts = token.split('.');
    if (parts.length !== 4) return null;
    const [id, userId, exp, mac] = parts;
    if (Number(id) !== trackId || !userId || !exp || !mac) return null;
    if (Number(exp) < Date.now()) return null;
    const payload = `${id}.${userId}.${exp}`;
    const expected = createHmac('sha256', this.secret()).update(payload).digest('base64url');
    const left = Buffer.from(mac);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
    return { userId };
  }
}
