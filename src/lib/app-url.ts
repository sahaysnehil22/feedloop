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
    : `${isLocalHost(trimmed) ? "http" : "https"}://${trimmed}`;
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

/**
 * Loopback / private-network / mDNS hosts serve plain http in dev;
 * repairing them to https pointed the snippet at a dead scheme.
 * Public hosts (including 172.x outside 172.16.0.0/12 and names
 * merely starting with "localhost") still get https.
 */
function isLocalHost(schemeless: string): boolean {
  // Let the URL parser canonicalise first: browsers resolve the
  // loopback shorthands 127.1, 0x7f000001 and 2130706433 to
  // 127.0.0.1, which a dotted-quad regex on the raw text missed.
  let host = schemeless.split(/[:/]/)[0].toLowerCase();
  try {
    host = new URL(`http://${schemeless}`).hostname.toLowerCase();
  } catch {
    // Unparseable: fall through with the raw host text.
  }
  if (host === "localhost" || host === "localhost." || host.endsWith(".local")) {
    return true;
  }
  if (schemeless.toLowerCase().startsWith("[::1]")) return true;
  // Private IPv6 literals: unique-local fc00::/7 and link-local
  // fe80::/10 are LAN addresses like 192.168/16, not public https.
  const v6 = /^\[([0-9a-f:]+)\]/.exec(schemeless.toLowerCase());
  if (v6) {
    const first = parseInt(v6[1].split(":")[0] || "0", 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // Link-local and CGNAT (Tailscale) dev hosts serve plain http.
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    host === "0.0.0.0"
  );
}
