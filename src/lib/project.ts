/**
 * Coerce a raw Firestore project document into a Project. This
 * mapping was copy-pasted in the public API, dashboard list and
 * dashboard detail, each trusting stored values: an invalid theme /
 * position / language flowed straight to the widget, accent_color
 * was used as a CSS colour unvalidated, and hide_badge used
 * truthiness so the string "false" hid the badge.
 */
import { normalizeLang, type Project } from "./types.ts";
import { toISO } from "./time.ts";

export const DEFAULT_ACCENT = "#111111";
const ACCENT_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normalizeAccent(v: unknown): string {
  if (typeof v !== "string" || !ACCENT_RE.test(v)) return DEFAULT_ACCENT;
  // Expand #rgb to #rrggbb: the dashboard colour input only accepts
  // the long form, so a stored #0af rendered as black there and
  // saving settings silently overwrote the accent with #000000.
  return v.length === 4
    ? `#${[...v.slice(1)].map((c) => c + c).join("")}`
    : v;
}

export function normalizeProject(
  id: string,
  data: Record<string, unknown>
): Project {
  return {
    id,
    // Trim and cap like the dashboard form does (maxLength 80): a
    // hand-edited 10k name flowed straight into the widget header,
    // and a padded public_key broke the install snippet lookup.
    name: typeof data.name === "string" ? data.name.trim().slice(0, 80) : "",
    public_key:
      typeof data.public_key === "string" ? data.public_key.trim() : "",
    accent_color: normalizeAccent(data.accent_color),
    widget_position:
      data.widget_position === "bottom-left" ? "bottom-left" : "bottom-right",
    theme: data.theme === "dark" ? "dark" : "light",
    language: normalizeLang(
      typeof data.language === "string" ? data.language : null
    ),
    hide_badge: data.hide_badge === true,
    created_at: toISO(data.created_at),
  };
}
