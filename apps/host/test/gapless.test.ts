import { describe, expect, it } from 'vitest';
import { planPrefetch, playlistLengthAfter, shouldAdvancePrefetched } from '../src/services/gapless.js';

describe('gapless prefetch decisions', () => {
  it('appends the next track only while the playlist stays at two', () => {
    const append = planPrefetch({ playlistLength: 1, prefetchedId: null, nextId: 5 });
    expect(append).toEqual([{ op: 'append', itemId: 5 }]);
    expect(playlistLengthAfter(1, append)).toBe(2);

    const same = planPrefetch({ playlistLength: 2, prefetchedId: 5, nextId: 5 });
    expect(same).toEqual([]);
    expect(playlistLengthAfter(2, same)).toBe(2);

    const swap = planPrefetch({ playlistLength: 2, prefetchedId: 5, nextId: 9 });
    expect(swap).toEqual([
      { op: 'drop-prefetch' },
      { op: 'append', itemId: 9 },
    ]);
    expect(playlistLengthAfter(2, swap)).toBeLessThanOrEqual(2);

    const drop = planPrefetch({ playlistLength: 2, prefetchedId: 5, nextId: null });
    expect(drop).toEqual([{ op: 'drop-prefetch' }]);
    expect(playlistLengthAfter(2, drop)).toBe(1);

    const full = planPrefetch({ playlistLength: 2, prefetchedId: null, nextId: 4 });
    expect(full).toEqual([]);
  });

  it('treats eof with a prefetched id as an advance, not a fresh load', () => {
    expect(shouldAdvancePrefetched(8, 'eof')).toBe(true);
    expect(shouldAdvancePrefetched(8, 'stop')).toBe(false);
    expect(shouldAdvancePrefetched(null, 'eof')).toBe(false);
  });
});
