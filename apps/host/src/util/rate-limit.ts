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
}
