/**
 * Normalise NEXT_PUBLIC_APP_URL for snippet building. Callers append
 * "/loader.js", so a configured trailing slash ("https://host/")
 * produced "//loader.js" in the install snippet. Kept free of
 * Firebase imports (unlike firebase.ts, where appUrl lives) so it
 * can be unit-tested directly, same as time.ts.
 *
 * A schemeless host ("feedloop.example.com") is repaired with https
 * (http for localhost) instead of producing a relative snippet src
 * that 404s on the customer's site; non-http(s) schemes and
 * unparseable values fall back to the local dev default. Query and
 * hash are dropped: they would land before the appended path.
 */
const FALLBACK = "http://localhost:3000";

export function normalizeAppUrl(raw: string | undefined): string {
  // Protocol-relative "//host" pasted from a snippet: strip the
  // slashes so the schemeless repair below picks the right scheme
  // (https:////localhost:3000 parsed as https on localhost).
  const trimmed = (raw ?? "").trim().replace(/^\/\//, "");
  if (!trimmed) return FALLBACK;
  const withScheme = /^[a-z][a-z0-9+.-]*:(?![0-9])/i.test(trimmed)
    ? trimmed
    : `${/^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(:|\/|$)/i.test(trimmed) ? "http" : "https"}://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return FALLBACK;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return FALLBACK;
  if (!url.hostname) return FALLBACK;
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}
