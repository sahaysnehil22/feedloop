/**
 * Anonymous voter identity, shared by the widget (which mints and
 * stores the id) and the vote API route (which validates it), so the
 * two sides can never drift apart.
 */
export const VOTER_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function isValidVoterId(v: unknown): v is string {
  return typeof v === "string" && VOTER_ID_RE.test(v);
}

/**
 * Mint a voter id that always satisfies VOTER_ID_RE. The previous
 * Math.random().toString(36).slice(2) fallback could return as
 * little as one character ("v_i" when localStorage was unavailable),
 * which the server then rejected as bad_voter on every vote.
 * `fill` is injectable for tests.
 */
export function makeVoterId(
  fill: (bytes: Uint8Array) => void = (bytes) => {
    crypto.getRandomValues(bytes);
  }
): string {
  try {
    const bytes = new Uint8Array(12);
    fill(bytes);
    return (
      "v_" +
      Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
    );
  } catch {
    // No WebCrypto (very old browser / odd embed): still emit a
    // fixed-length id from Math.random rather than a short one.
    const alphabet =
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "v_";
    for (let i = 0; i < 24; i++) {
      out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
  }
}
