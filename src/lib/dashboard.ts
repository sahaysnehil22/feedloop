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
