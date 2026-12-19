/**
 * Parse the widget's localStorage state defensively. Values there
 * can be corrupted, hand-edited, or written by an older build:
 * JSON.parse("null") for the voted map used to crash rendering on
 * the first `voted[id]` lookup, and a non-numeric seen timestamp
 * made the unread badge permanently zero (NaN comparisons).
 */

export function parseVoted(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) out[k] = true;
    }
    return out;
  } catch {
    return {};
  }
}

/** Epoch ms of last changelog view; 0 (everything unread) if unusable. */
export function parseSeenAt(raw: string | null, now: number = Date.now()): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // A future timestamp (clock change) would hide new entries.
  return Math.min(n, now);
}

export function countUnread(publishedAts: string[], seenAt: number): number {
  return publishedAts.filter((iso) => {
    const t = new Date(iso).getTime();
    return Number.isFinite(t) && t > seenAt;
  }).length;
}
