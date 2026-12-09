export class RateLimit {
  private hits = new Map<string, number[]>();

  allow(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0]!)) / 1000));
      this.hits.set(key, recent);
      return { ok: false, retryAfterSec };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { ok: true, retryAfterSec: 0 };
  }

  /** Whether the key is already at the limit. Does not record a hit. */
  status(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
    this.hits.set(key, recent);
    if (recent.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - recent[0]!)) / 1000));
      return { ok: false, retryAfterSec };
    }
    return { ok: true, retryAfterSec: 0 };
  }

  /** Record one failed attempt. */
  fail(key: string, windowMs: number): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
    recent.push(now);
    this.hits.set(key, recent);
  }
}
