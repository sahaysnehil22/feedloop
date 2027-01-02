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
import { cleanTitle } from "./public-api-helpers.ts";

export const DEFAULT_ACCENT = "#111111";
// Bare hex ("0af", "ff0000") counts too: brand colours are
// commonly copied without the hash.
const ACCENT_RE = /^#?(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** rgb()/rgba() accent (design-tool copy) as #rrggbb, or null. */
function rgbAccentToHex(accent: string): string | null {
  const m =
    /^rgba?\(\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)(?:\s*[,/]\s*-?[\d.]+%?)?\s*\)$/i.exec(
      accent
    );
  if (!m) return null;
  const channel = (raw: string): number => {
    const n = raw.endsWith("%")
      ? (parseFloat(raw) / 100) * 255
      : parseFloat(raw);
    return Math.min(255, Math.max(0, Math.round(n)));
  };
  return `#${[m[1], m[2], m[3]]
    .map((c) => channel(c).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function normalizeAccent(v: unknown): string {
  const accent = typeof v === "string" ? v.trim() : "";
  if (!ACCENT_RE.test(accent)) {
    // rgb() brand colours copied from design tools reverted to
    // near-black, and saving settings overwrote them for good.
    return rgbAccentToHex(accent) ?? DEFAULT_ACCENT;
  }
  // Expand #rgb to #rrggbb: the dashboard colour input only accepts
  // the long form, so a stored #0af rendered as black there and
  // saving settings silently overwrote the accent with #000000.
  // Alpha forms (#rgba / #rrggbbaa) drop the alpha channel for the
  // same reason instead of reverting the whole colour to default.
  const hex = accent.replace(/^#/, "");
  if (hex.length === 3 || hex.length === 4) {
    return `#${[...hex.slice(0, 3)].map((c) => c + c).join("")}`;
  }
  return `#${hex.slice(0, 6)}`;
}

/** "dark", "dark_mode", "DarkMode" -> "dark" (likewise light), else null. */
export function canonicalTheme(v: unknown): "light" | "dark" | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "dark" || s === "darkmode") return "dark";
  if (s === "light" || s === "lightmode") return "light";
  return null;
}

/** Position spellings ("bottom_left", "bottomLeft", "bottom.left") -> canonical, else null. */
export function canonicalPosition(
  v: unknown
): "bottom-right" | "bottom-left" | null {
  if (typeof v !== "string") return null;
  const s = v
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // Separator-less "bottomleft" is the same hand-edit.
  if (s === "bottomleft") return "bottom-left";
  if (s === "bottomright") return "bottom-right";
  return s === "bottom-left" || s === "bottom-right" ? s : null;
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
    // cleanTitle, not trim+cap: a hand-edited bidi override or
    // newline in the name reached the widget header raw.
    name: cleanTitle(data.name, 80),
    public_key:
      typeof data.public_key === "string" ? data.public_key.trim() : "",
    accent_color: normalizeAccent(data.accent_color),
    // Snake_case "bottom_left", camelCase "bottomLeft" and dotted
    // "bottom.left" are the natural hand-edits; only the hyphen
    // form counted and the pill silently stayed bottom-right.
    widget_position:
      canonicalPosition(data.widget_position) ?? "bottom-right",
    // "dark_mode" / "DarkMode" are the natural hand-edits next to
    // the snake_case fields; only exact "dark" counted.
    theme: canonicalTheme(data.theme) ?? "light",
    language: normalizeLang(
      typeof data.language === "string" ? data.language : null
    ),
    // "true"/"yes"/"on" strings hide, "false"/"no"/"off" do not:
    // hid the badge for both, strict equality for neither.
    hide_badge:
      data.hide_badge === true ||
      data.hide_badge === 1 ||
      (typeof data.hide_badge === "string" &&
        ["true", "1", "yes", "on"].includes(
          data.hide_badge.trim().toLowerCase()
        )),
    created_at: toISO(data.created_at),
  };
}
export interface SettingsUpdate {
  name: string;
  accent_color: string;
  widget_position: "bottom-right" | "bottom-left";
  theme: "light" | "dark";
  language: "en" | "es";
  hide_badge: boolean;
}

/**
 * Canonical settings payload for the dashboard save, or null when
 * the name is blank once cleaned. Save previously wrote form
 * values raw: a name of only bidi/zero-width characters passed
 * trim, stored, then read back as "" everywhere, and a blank name
 * silently kept the old one while the page showed "Saved."
 */
export function normalizeSettings(form: {
  name: unknown;
  accent_color: unknown;
  widget_position: unknown;
  theme: unknown;
  language: unknown;
  hide_badge: unknown;
}): SettingsUpdate | null {
  const name = cleanTitle(form.name, 80);
  if (!name) return null;
  const norm = normalizeProject("", {
    name,
    accent_color: form.accent_color,
    widget_position: form.widget_position,
    theme: form.theme,
    language: form.language,
    hide_badge: form.hide_badge,
  });
  return {
    name: norm.name,
    accent_color: norm.accent_color,
    widget_position: norm.widget_position,
    theme: norm.theme,
    language: norm.language,
    hide_badge: norm.hide_badge,
  };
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

/**
 * True when the settings form holds edits save would change.
 * Compares the canonical payload (what save writes) with the
 * stored project, so padding/case the save canonicalises away
 * does not warn, while a blanked name (unsaveable) still counts
 * as an unsaved edit worth warning about.
 */
export function settingsDirty(
  form: Parameters<typeof normalizeSettings>[0],
  project: SettingsUpdate
): boolean {
  const next = normalizeSettings(form);
  if (!next) return true;
  return (
    next.name !== project.name ||
    next.accent_color.toLowerCase() !== project.accent_color.toLowerCase() ||
    next.widget_position !== project.widget_position ||
    next.theme !== project.theme ||
    next.language !== project.language ||
    next.hide_badge !== project.hide_badge
  );
}
