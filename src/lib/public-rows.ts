/**
 * Coerce raw Firestore documents into the public API row shapes.
 *
 * Documents can be hand-edited in the Firebase console or predate a
 * field, so nothing here trusts the stored types: a missing
 * description used to reach the widget as `undefined` and crash its
 * search filter (`x.description.toLowerCase()`), and a non-numeric
 * votes value made the sort comparator return NaN, which leaves
 * ordering undefined. Pure and Firebase-free so it is unit-testable.
 */
import { compareISOAsc, toISO } from "./time.ts";
import { cleanStr, cleanTitle } from "./public-api-helpers.ts";
import { canonicalStatus, type InternalNote, type Status } from "./types.ts";

export interface PublicSuggestion {
  id: string;
  title: string;
  description: string;
  status: Status;
  votes: number;
  created_at: string;
}

export interface PublicChangelogEntry {
  id: string;
  title: string;
  body: string;
  published_at: string;
}

function text(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// Cap at the same limits the forms/API enforce (title 140,
// description 2000, changelog body 5000 graphemes): a hand-edited
// document with a megabyte title was served whole to every widget
// visitor and rendered as a page-breaking card.
function cappedText(v: unknown, max: number): string {
  return cleanStr(text(v), max);
}

/** No board has more voters than this; caps hand-edited absurdity. */
export const MAX_VOTES = 1_000_000;

export function normalizeVotes(v: unknown): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  // A hand-edited 1e21 was served raw and rendered in scientific
  // notation on the vote button.
  return Math.min(MAX_VOTES, Math.max(0, Math.floor(n)));
}

/**
 * Vote count after one up/down action, given the untrusted stored
 * value and whether this voter already has a vote recorded. The
 * route previously trusted `typeof votes === "number"`, so a stored
 * NaN propagated into the write and a string count reset to 1.
 */
export function nextVoteCount(
  stored: unknown,
  action: "up" | "down",
  hasVoted: boolean
): number {
  const current = normalizeVotes(stored);
  if (action === "up") return hasVoted ? current : Math.min(MAX_VOTES, current + 1);
  return hasVoted ? Math.max(0, current - 1) : current;
}

export function normalizeStatus(v: unknown): Status {
  // Hand-edited case/padding/separators ("Discarded", " planned ",
  // "in-progress") are the same status; falling back to "open"
  // kept a discarded idea public and emptied roadmap columns.
  return canonicalStatus(v) ?? "open";
}

export function isDiscarded(data: Record<string, unknown>): boolean {
  return normalizeStatus(data.status) === "discarded";
}

export function publicSuggestion(
  id: string,
  data: Record<string, unknown>
): PublicSuggestion {
  return {
    id,
    title: cleanTitle(data.title, 140),
    description: cappedText(data.description, 2000),
    status: normalizeStatus(data.status),
    votes: normalizeVotes(data.votes),
    created_at: toISO(data.created_at),
  };
}

export function publicChangelogEntry(
  id: string,
  data: Record<string, unknown>
): PublicChangelogEntry {
  return {
    id,
    title: cleanTitle(data.title, 140),
    body: cappedText(data.body, 5000),
    published_at: toISO(data.published_at),
  };
}

/** Newest first, with missing/invalid dates ("") always last. */
function compareISODesc(a: string, b: string): number {
  if (a === b) return 0;
  if (a === "") return 1;
  if (b === "") return -1;
  return b.localeCompare(a);
}

export function compareSuggestions(
  a: PublicSuggestion,
  b: PublicSuggestion
): number {
  if (b.votes !== a.votes) return b.votes - a.votes;
  const byDate = compareISODesc(a.created_at, b.created_at);
  if (byDate !== 0) return byDate;
  // Exact tie: deterministic id order, not Firestore return order.
  return a.id.localeCompare(b.id);
}

export function compareChangelog(
  a: PublicChangelogEntry,
  b: PublicChangelogEntry
): number {
  const byDate = compareISODesc(a.published_at, b.published_at);
  return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
}

/**
 * True when a changelog entry may be served publicly. A future
 * published_at (hand-edited or pre-scheduled in the console) leaked
 * unreleased news to the widget; undated entries stay visible,
 * sorted last, so the owner can still fix them from the dashboard.
 */
export function isPublished(entry: PublicChangelogEntry, now: number = Date.now()): boolean {
  if (!entry.published_at) return true;
  const t = Date.parse(entry.published_at);
  return !Number.isFinite(t) || t <= now;
}

/**
 * Whether a suggestion may be linked from a changelog entry.
 * Discarded ideas stay unlinked; everything else can, so publishing
 * the news for an in-progress idea links it and launches it. The
 * dashboard previously offered only already-launched suggestions.
 */
export function canLinkToChangelog(status: Status): boolean {
  return status !== "discarded";
}

/**
 * The link to store at publish time. The select value can outlive
 * its suggestion (deleted or discarded after choosing it), which
 * published a dangling suggestion_id and then errored flipping
 * that suggestion to launched.
 */
export function resolveNewsLink(
  link: string,
  suggestions: readonly { id: string; status: Status }[]
): string | null {
  // Trim like every other id path (widget row parsers): a padded
  // select value matched nothing, so publishing silently dropped
  // the link and never flipped the suggestion to launched. The
  // stored id is returned trimmed, never padded.
  const wanted = typeof link === "string" ? link.trim() : "";
  if (!wanted) return null;
  const target = suggestions.find(
    (x) => typeof x.id === "string" && x.id.trim() === wanted
  );
  return target && canLinkToChangelog(target.status) ? target.id.trim() : null;
}

/**
 * One internal note from a raw Firestore document, capped like the
 * note form (2000 graphemes): a hand-edited megabyte body rendered
 * whole in the dashboard notes box.
 */
export function publicNote(
  id: string,
  suggestionId: string,
  data: Record<string, unknown>
): InternalNote {
  return {
    id,
    suggestion_id: suggestionId,
    body: cappedText(data.body, 2000),
    created_at: toISO(data.created_at),
  };
}

/**
 * Fetched notes merged with any added locally while the fetch was
 * in flight, oldest first. Replacing the list with the fetch
 * result dropped a just-added note; keeping only the local list
 * hid every existing note behind a count of one.
 */
export function mergeNotes(
  fetched: InternalNote[],
  local: InternalNote[] | undefined
): InternalNote[] {
  const byId = new Map<string, InternalNote>();
  for (const n of fetched) byId.set(n.id, n);
  for (const n of local ?? []) if (!byId.has(n.id)) byId.set(n.id, n);
  return [...byId.values()].sort((a, b) => {
    const byDate = compareISOAsc(a.created_at, b.created_at);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}
