export interface FairItem {
  userId: string | null;
  addedByAdmin: boolean;
  sortKey: number;
}

/** Sort key for a new waiting song. Never rewrites the songs already waiting. */
export function fairSortKey(items: FairItem[], userId: string, isAdmin: boolean): number {
  const ordered = [...items].sort((a, b) => a.sortKey - b.sortKey);
  const max = ordered.reduce((highest, item) => Math.max(highest, item.sortKey), 0);
  if (isAdmin || ordered.length === 0) return max + 1;

  const counts = new Map<string, number>();
  const annotated = ordered.map((item) => {
    if (item.addedByAdmin || !item.userId) return { ...item, turn: Number.POSITIVE_INFINITY };
    const turn = counts.get(item.userId) ?? 0;
    counts.set(item.userId, turn + 1);
    return { ...item, turn };
  });
  const myTurn = counts.get(userId) ?? 0;
  let afterIndex = -1;
  for (let index = 0; index < annotated.length; index += 1) {
    if ((annotated[index]?.turn ?? Infinity) <= myTurn) afterIndex = index;
  }
  const before = afterIndex >= 0 ? annotated[afterIndex] : undefined;
  const next = annotated[afterIndex + 1];
  if (!before) return (next?.sortKey ?? 1) - 1;
  if (!next) return before.sortKey + 1;
  return (before.sortKey + next.sortKey) / 2;
}
