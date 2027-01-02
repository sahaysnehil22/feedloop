export type Lang = "en" | "es";

export type Status = "open" | "planned" | "in_progress" | "launched" | "discarded";

export interface Project {
  id: string;
  name: string;
  public_key: string;
  accent_color: string;
  widget_position: "bottom-right" | "bottom-left";
  theme: "light" | "dark";
  language: Lang;
  hide_badge: boolean;
  created_at: string;
}

export interface Suggestion {
  id: string;
  project_id: string;
  title: string;
  description: string;
  status: Status;
  votes: number;
  created_at: string;
}

export interface ChangelogEntry {
  id: string;
  project_id: string;
  title: string;
  body: string;
  suggestion_id: string | null;
  published_at: string;
}

export interface InternalNote {
  id: string;
  suggestion_id: string;
  body: string;
  created_at: string;
}

export const STATUSES: Status[] = ["open", "planned", "in_progress", "launched", "discarded"];

export const ROADMAP_STATUSES: Status[] = ["planned", "in_progress", "launched"];

/**
 * Map any language tag to a supported UI language by its primary
 * subtag, so BCP 47 tags from browsers, embed attributes or project
 * settings ("es-ES", "es_MX", "ES") resolve to Spanish instead of
 * silently falling back to English. Unknown tags default to English.
 */
export function normalizeLang(v: unknown): Lang {
  // Unknown, not just string: Next.js delivers a repeated query
  // param (?lang=es&lang=en) as an array, and v.trim threw on it.
  const primary =
    typeof v === "string" ? v.trim().toLowerCase().split(/[-_\s(]/)[0] : "";
  // Language names too: embedders write data-feedloop-lang="spanish"
  // and hand-edited settings hold "español"; both fell back to English.
  if (
    primary === "es" || primary === "esp" || primary === "spa" || primary === "spanish" ||
    primary === "español" || primary === "espanol" || primary === "castellano"
  ) {
    return "es";
  }
  return "en";
}

/**
 * First value of a Next.js search param. Repeated params arrive as
 * an array despite the usual Record<string, string> typing; taking
 * the first matches URLSearchParams.get semantics elsewhere.
 */
export function firstSearchParam(
  v: string | string[] | undefined
): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Canonical status from an untrusted value, or null. Hand-edited
 * documents use the natural spellings ("in-progress", "In
 * Progress", " Planned "); strict equality fell back to "open"
 * and the idea vanished from its roadmap column.
 */
export function canonicalStatus(v: unknown): Status | null {
  if (typeof v !== "string") return null;
  // Split camelCase before lowercasing ("inProgress" is the natural
  // JS spelling a console hand-edit produces), and treat dots and
  // doubled separators like the space/hyphen forms.
  const s = v
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    // Slash joins too ("in/progress"), and stray punctuation at
    // either end ("planned.", "_launched_") is console-edit noise.
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return STATUSES.includes(s as Status) ? (s as Status) : null;
}
