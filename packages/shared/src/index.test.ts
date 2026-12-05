import { describe, expect, it } from 'vitest';
import { parseJoinUrl } from './join-url.js';
import { helloResponseSchema } from './schemas.js';
import { PRODUCT_NAME } from './limits.js';

describe('shared', () => {
  it('names the product', () => {
    expect(PRODUCT_NAME).toBe('Hrvatko Jukebox');
  });

  it('parses a hello payload', () => {
    const parsed = helloResponseSchema.parse({
      hostId: 'abc',
      name: PRODUCT_NAME,
      version: '0.1.0',
      partyMode: 'personal',
      joinLocked: false,
      setupRequired: true,
    });
    expect(parsed.setupRequired).toBe(true);
  });

  it('reads a join QR', () => {
    expect(parseJoinUrl('http://192.168.1.20:8787/join?t=abc&h=host-1')).toEqual({
      apiBase: 'http://192.168.1.20:8787',
      joinToken: 'abc',
      hostId: 'host-1',
    });
    expect(parseJoinUrl('not a url')).toBeNull();
  });
});
