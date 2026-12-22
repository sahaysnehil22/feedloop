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
    // Grapheme cap, not slice(0, 80): UTF-16 slicing cut an emoji
    // at the boundary into a lone surrogate in the widget header.
    name: typeof data.name === "string" ? capGraphemes(data.name.trim(), 80) : "",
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

function capGraphemes(text: string, max: number): string {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const parts = Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (x) => x.segment)
    : Array.from(text);
  return parts.slice(0, max).join("");
}

/**
 * Install snippet for the dashboard. The public key is interpolated
 * into an HTML attribute the owner pastes into their site, so escape
 * it: a hand-edited key containing a quote broke out of the
 * attribute in the copied snippet.
 */
export function installSnippet(appUrl: string, publicKey: string): string {
  const esc = (v: string) =>
    v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<script async src="${esc(appUrl)}/loader.js"\n        data-feedloop-key="${esc(publicKey)}"></script>`;
}
