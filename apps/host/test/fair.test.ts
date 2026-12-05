import { describe, expect, it } from 'vitest';
import { fairSortKey, type FairItem } from '../src/services/fair.js';

function place(items: FairItem[], userId: string, isAdmin = false): FairItem[] {
  const sortKey = fairSortKey(items, userId, isAdmin);
  return [...items, { userId, addedByAdmin: isAdmin, sortKey }].sort((a, b) => a.sortKey - b.sortKey);
}

describe('fair ordering', () => {
  it('interleaves each guest’s next song', () => {
    let items: FairItem[] = [];
    items = place(items, 'a');
    items = place(items, 'b');
    items = place(items, 'a');
    items = place(items, 'c');
    expect(items.map((item) => item.userId)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('puts an admin song at the end without moving anyone else', () => {
    const before: FairItem[] = [
      { userId: 'a', addedByAdmin: false, sortKey: 1 },
      { userId: 'b', addedByAdmin: false, sortKey: 2 },
    ];
    const next = fairSortKey(before, 'host', true);
    expect(next).toBeGreaterThan(2);
    expect(before.map((item) => item.sortKey)).toEqual([1, 2]);
  });
});
