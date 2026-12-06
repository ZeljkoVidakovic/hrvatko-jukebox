export const MAX_PLAYLIST = 2;

export type PrefetchAction =
  | { op: 'append'; itemId: number }
  | { op: 'drop-prefetch' }
  | { op: 'replace'; itemId: number };

/**
 * What to do so mpv's playlist stays at most two entries:
 * the current file, and optionally the next one already appended.
 * The appended item stays `queued` in the database until it actually starts.
 */
export function planPrefetch(input: {
  playlistLength: number;
  prefetchedId: number | null;
  nextId: number | null;
}): PrefetchAction[] {
  const length = Math.max(0, input.playlistLength);
  const { prefetchedId, nextId } = input;
  if (length <= 0) {
    if (nextId == null) return [];
    return [{ op: 'replace', itemId: nextId }];
  }
  if (nextId == null) {
    if (prefetchedId != null) return [{ op: 'drop-prefetch' }];
    return [];
  }
  if (prefetchedId === nextId) return [];
  if (prefetchedId != null) {
    return [{ op: 'drop-prefetch' }, { op: 'append', itemId: nextId }];
  }
  if (length >= MAX_PLAYLIST) return [];
  return [{ op: 'append', itemId: nextId }];
}

export function playlistLengthAfter(length: number, actions: PrefetchAction[]): number {
  let next = length;
  for (const action of actions) {
    if (action.op === 'append') next += 1;
    if (action.op === 'drop-prefetch') next = Math.max(1, next - 1);
    if (action.op === 'replace') next = 1;
  }
  return next;
}

/** eof of a track that already has the next file appended should not loadfile-replace. */
export function shouldAdvancePrefetched(prefetchedId: number | null, reason: string): boolean {
  return prefetchedId != null && reason === 'eof';
}
