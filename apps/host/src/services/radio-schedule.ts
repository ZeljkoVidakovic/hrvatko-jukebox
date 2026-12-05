export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** True when weekly refetch is on and the last check is missing or at least a week old. */
export function weeklyRefetchDue(input: {
  enabled: boolean;
  lastCheckedAt: number | null;
  now: number;
}): boolean {
  if (!input.enabled) return false;
  if (input.lastCheckedAt == null) return true;
  return input.now - input.lastCheckedAt >= WEEK_MS;
}
