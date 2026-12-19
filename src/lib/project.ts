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
  return typeof v === "string" && ACCENT_RE.test(v) ? v : DEFAULT_ACCENT;
}

export function normalizeProject(
  id: string,
  data: Record<string, unknown>
): Project {
  return {
    id,
    name: typeof data.name === "string" ? data.name : "",
    public_key: typeof data.public_key === "string" ? data.public_key : "",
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
