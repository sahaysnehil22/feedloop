/**
 * Pure dashboard state helpers, kept Firebase/React-free so the
 * ordering and guard rules are unit-testable like the public rows.
 */
import { ROADMAP_STATUSES, type Project, type Status, type Suggestion } from "./types.ts";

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

/** Adjacent roadmap stage, or null at either end / off-roadmap. */
export function nextRoadmapStatus(status: Status, dir: -1 | 1): Status | null {
  const i = ROADMAP_STATUSES.indexOf(status);
  if (i === -1) return null;
  return ROADMAP_STATUSES[i + dir] ?? null;
}

/**
 * Copy text, async Clipboard API first, legacy fallback second.
 * navigator.clipboard only exists in secure contexts and can
 * reject on permission, so a copy button that only calls it
 * silently does nothing on http dashboards / older browsers.
 * Dependencies are injected so both paths are unit-testable.
 */
export async function copyText(
  text: string,
  env: {
    writeText?: (t: string) => Promise<void>;
    fallbackCopy?: (t: string) => boolean;
  }
): Promise<boolean> {
  if (env.writeText) {
    try {
      await env.writeText(text);
      return true;
    } catch {
      /* fall through to the legacy path */
    }
  }
  try {
    return env.fallbackCopy ? env.fallbackCopy(text) : false;
  } catch {
    return false;
  }
}

/**
 * APG tablist keyboard pattern: Left/Right move (wrapping),
 * Home/End jump to the ends, anything else is not ours.
 * Returns the index to select+focus, or null.
 */
export function nextTabIndex(
  current: number,
  count: number,
  key: string
): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * Suggestions as CSV for planning in a spreadsheet. Titles and
 * descriptions are visitor-supplied: quote cells containing
 * commas/quotes/newlines (doubling inner quotes), and prefix a
 * leading =, +, - or @ with an apostrophe so a crafted title
 * cannot become a live spreadsheet formula on open.
 */
export function suggestionsCsv(rows: readonly Suggestion[]): string {
  const cell = (v: string | number): string => {
    let s = String(v);
    if (/^\s*[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ["title,description,status,votes,created_at"];
  for (const r of rows) {
    lines.push(
      [cell(r.title), cell(r.description), cell(r.status), cell(r.votes), cell(r.created_at)].join(",")
    );
  }
  return lines.join("\r\n");
}
