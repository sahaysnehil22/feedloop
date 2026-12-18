/**
 * Pure helpers for the public API routes.
 *
 * Kept free of Next.js / Firebase imports so they can be unit-tested
 * directly with `node --test` (see tests/). Route-facing wrappers
 * (request parsing, JSON responses, project lookup) live in
 * public-api.ts.
 */

export interface RateBucket {
  count: number;
  reset: number;
}

export type RateBuckets = Map<string, RateBucket>;

const lastSweepAt = new WeakMap<RateBuckets, number>();

/** Sweep expired buckets once the map grows past this many entries. */
export const RATE_BUCKET_SWEEP_AT = 1024;
/** Hard cap on tracked buckets, so memory stays bounded under IP churn. */
export const RATE_BUCKET_MAX = 10_000;

/**
 * Fixed-window rate limit check against a caller-owned bucket map.
 * Returns true when the request is allowed. `now` is injectable so
 * tests can advance time without waiting.
 *
 * The map is self-cleaning: expired buckets are swept once it grows
 * past RATE_BUCKET_SWEEP_AT, and if it still exceeds RATE_BUCKET_MAX
 * (many distinct IPs inside one window) the oldest buckets are
 * evicted. Eviction slightly weakens limiting for the evicted keys
 * under a flood, which is preferable to unbounded memory growth on a
 * long-lived server instance.
 */
export function rateLimitBucket(
  buckets: RateBuckets,
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): boolean {
  // Sweep at most once per window so a large map does not turn every
  // request into an O(n) scan.
  if (
    buckets.size >= RATE_BUCKET_SWEEP_AT &&
    now - (lastSweepAt.get(buckets) ?? 0) >= windowMs
  ) {
    lastSweepAt.set(buckets, now);
    for (const [k, v] of buckets) {
      if (now > v.reset) buckets.delete(k);
    }
  }
  if (!buckets.has(key) && buckets.size >= RATE_BUCKET_MAX) {
    // Evict oldest-first (Map keeps insertion order) to stay bounded.
    for (const k of buckets.keys()) {
      if (buckets.size < RATE_BUCKET_MAX) break;
      buckets.delete(k);
    }
  }
  const b = buckets.get(key);
  if (!b || now > b.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= max;
}

const BANNED = [
  "viagra", "cialis", "casino", "porn", "xxx", "crypto giveaway",
  "free money", "make money fast",
];

export function looksSpam(text: string): boolean {
  const t = text.toLowerCase();
  if (/(.)\1{9,}/.test(t)) return true; // aaaaaaaaaa
  if (/https?:\/\//.test(t) && t.length < 60) return true; // bare link drops
  return BANNED.some((w) => t.includes(w));
}

export function cleanStr(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
