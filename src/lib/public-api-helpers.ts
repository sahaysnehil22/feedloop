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

/**
 * Fixed-window rate limit check against a caller-owned bucket map.
 * Returns true when the request is allowed. `now` is injectable so
 * tests can advance time without waiting.
 */
export function rateLimitBucket(
  buckets: RateBuckets,
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): boolean {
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
