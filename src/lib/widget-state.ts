/**
 * Parse the widget's localStorage state defensively. Values there
 * can be corrupted, hand-edited, or written by an older build:
 * JSON.parse("null") for the voted map used to crash rendering on
 * the first `voted[id]` lookup, and a non-numeric seen timestamp
 * made the unread badge permanently zero (NaN comparisons).
 */

import { foldForSearch } from "./fold.ts";

/** Board search: accent-insensitive title/description match. */
export function matchesSearch(
  row: { title: string; description?: string },
  query: string
): boolean {
  const q = foldForSearch(query.trim());
  if (!q) return true;
  return (
    foldForSearch(row.title).includes(q) ||
    foldForSearch(row.description ?? "").includes(q)
  );
}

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

/** Optimistic vote count, never below zero. */
export function applyVoteDelta(votes: number, delta: number): number {
  return Math.max(0, votes + delta);
}

/**
 * The server-confirmed vote count from a vote API payload, or null
 * when the payload is an error / malformed. fetch() only rejects on
 * network failure, so an HTTP 429/404 JSON error body must be
 * detected here or the optimistic vote is never reverted.
 */
export function confirmedVoteCount(payload: unknown): number | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p.error) return null;
  return typeof p.votes === "number" && Number.isFinite(p.votes)
    ? Math.max(0, Math.floor(p.votes))
    : null;
}

/**
 * JSON object body of one widget section request, or null when that
 * section failed: network error, non-2xx (whose body may be a proxy's
 * HTML error page, so .json() itself rejects), or a non-object body.
 * load() fetches config/suggestions/changelog together; only config
 * is essential, so a suggestions or changelog failure must degrade
 * that section to empty instead of rejecting the whole load and
 * marking the widget broken. The caller asserts the shape via T.
 */
export async function sectionJson<T = Record<string, unknown>>(
  req: Promise<{ ok: boolean; json: () => Promise<unknown> }>
): Promise<T | null> {
  try {
    const r = await req;
    if (!r.ok) return null;
    const body: unknown = await r.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return null;
    }
    return body as T;
  } catch {
    return null;
  }
}
