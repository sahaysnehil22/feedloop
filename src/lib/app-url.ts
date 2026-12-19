/**
 * Normalise NEXT_PUBLIC_APP_URL for snippet building. Callers append
 * "/loader.js", so a configured trailing slash ("https://host/")
 * produced "//loader.js" in the install snippet. Kept free of
 * Firebase imports (unlike firebase.ts, where appUrl lives) so it
 * can be unit-tested directly, same as time.ts.
 */
export function normalizeAppUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  return trimmed || "http://localhost:3000";
}
