/**
 * Pure dashboard state helpers, kept Firebase/React-free so the
 * ordering and guard rules are unit-testable like the public rows.
 */
import type { Project } from "./types.ts";

/** Newest first; undated projects last; id breaks exact ties. */
export function compareProjects(a: Project, b: Project): number {
  if (a.created_at !== b.created_at) {
    if (a.created_at === "") return 1;
    if (b.created_at === "") return -1;
    return b.created_at.localeCompare(a.created_at);
  }
  return a.id.localeCompare(b.id);
}

/**
 * Danger-zone confirmation. Paste padding is trimmed (a trailing
 * space left the button disabled with no hint why) but the word
 * stays case-sensitive so autocapitalised typing is deliberate.
 */
export function isDeleteConfirmed(v: string): boolean {
  return v.trim() === "DELETE";
}

/**
 * Latest-wins sequencing for per-row async actions: begin()
 * returns a token, and only the newest token for a key may apply
 * its result. Rapid status changes resolved out of order and the
 * older response overwrote the newer choice in local state.
 */
export function createLatestWins(): {
  begin: (key: string) => number;
  isLatest: (key: string, token: number) => boolean;
} {
  const current = new Map<string, number>();
  let next = 0;
  return {
    begin(key) {
      next += 1;
      current.set(key, next);
      return next;
    },
    isLatest(key, token) {
      return current.get(key) === token;
    },
  };
}
