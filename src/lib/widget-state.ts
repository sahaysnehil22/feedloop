/**
 * Parse the widget's localStorage state defensively. Values there
 * can be corrupted, hand-edited, or written by an older build:
 * JSON.parse("null") for the voted map used to crash rendering on
 * the first `voted[id]` lookup, and a non-numeric seen timestamp
 * made the unread badge permanently zero (NaN comparisons).
 */

import { foldForSearch } from "./fold.ts";
import { toISO } from "./time.ts";
import { canonicalStatus, normalizeLang, type ChangelogEntry, type Lang, type Suggestion } from "./types.ts";

/**
 * Board search: accent-insensitive title/description match. Every
 * query word must appear (in any order, across title+description):
 * "mode dark" used to match nothing because the whole query had to
 * appear as one contiguous substring.
 */
export function matchesSearch(
  row: { title: string; description?: string },
  query: string
): boolean {
  // Split on punctuation too: searching "dark-mode" or "node.js"
  // matched nothing against titles written "dark mode" / "Node JS",
  // because the whole punctuated query had to appear verbatim.
  const words = foldForSearch(query).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldForSearch(`${row.title} ${row.description ?? ""}`);
  return words.every((w) => haystack.includes(w));
}

export function parseVoted(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, boolean> = {};
    let kept = 0;
    for (const [rawKey, v] of Object.entries(parsed)) {
      // Row parsers trim ids; a padded key here never matched the
      // board's id, so the button showed unvoted for a real vote.
      const k = rawKey.trim();
      // "__proto__" assignment is a silent no-op on a plain object
      // and "constructor" shadows the prototype lookup the widget
      // relies on; neither is a real suggestion id.
      if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
      // Suggestion ids are short; a corrupted map with tens of
      // thousands of entries (or giant keys) was kept whole and
      // re-serialised on every vote.
      if (k.length > 128) continue;
      if (v === true && !out[k]) {
        out[k] = true;
        if (++kept >= 1000) break;
      }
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

export function countUnread(
  publishedAts: string[],
  seenAt: number,
  now: number = Date.now()
): number {
  return publishedAts.filter((iso) => {
    const t = new Date(iso).getTime();
    // A future-dated entry is not unread yet: it counted forever,
    // since seenAt is capped at now and can never pass it.
    return Number.isFinite(t) && t > seenAt && t <= now;
  }).length;
}

/** Mirrors the server MAX_VOTES cap (public-rows.ts) without pulling
 * that module into the widget bundle. */
const MAX_VOTES = 1_000_000;

/** Optimistic vote count, never below zero. */
export function applyVoteDelta(votes: number, delta: number): number {
  // NaN votes (malformed row) propagated through Math.max and
  // rendered as "NaN" on the vote button forever.
  const base = Number.isFinite(votes) ? votes : 0;
  const step = Number.isFinite(delta) ? delta : 0;
  // Floor like rowVotes/confirmedVoteCount: a fractional stored
  // count rendered "2.9" on the vote button.
  return Math.floor(Math.min(MAX_VOTES, Math.max(0, base + step)));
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
  // An explicit ok:false is a failure even without an error field
  // (same rule submitSucceeded applies to the submit path).
  if (p.error || isExplicitFalse(p.ok)) return null;
  return typeof p.votes === "number" && Number.isFinite(p.votes)
    ? Math.min(MAX_VOTES, Math.max(0, Math.floor(p.votes)))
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


/**
 * Row text from the payload, cleaned like the server cleans it
 * (public-api-helpers cleanStr/cleanTitle): the widget defence
 * trusted payload text itself, so a bidi override in a title
 * rendered the card reversed and control bytes reached the DOM.
 * Kept local so the widget bundle does not pull in the API helpers.
 */
function stripInvisible(text: string): string {
  return text
    // Blank fillers become a space, mirroring server cleanStr:
    // a filler-only title passed the visible check below (the
    // Hangul filler is a letter) and rendered as a blank card.
    .replace(/[\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2065\u2066-\u2069\ufeff\ufff0-\ufffb\u{e0001}\u{e0020}-\u{e007f}]/gu, "")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
}

function cleanRowTitle(text: string, max: number): string {
  // Strip first, then collapse: an invisible between two spaces
  // otherwise left a double space (mirrors server cleanTitle).
  const oneLine = stripInvisible(text).replace(/\s+/g, " ").trim();
  const capped = capGraphemes(oneLine, max).trimEnd();
  // Mirror server cleanTitle: no letter/digit/symbol means nothing
  // visible, so the row is dropped instead of rendering a
  // punctuation-only card.
  return /[\p{L}\p{N}\p{S}]/u.test(capped) ? capped : "";
}

function cleanRowBody(text: string, max: number): string {
  return capGraphemes(stripInvisible(text).trim(), max).trimEnd();
}

export interface SimilarRow {
  id: string;
  title: string;
  votes: number;
}

/**
 * Rows from the similar-ideas endpoint, minus malformed entries and
 * the exact title already typed. The widget previously trusted the
 * payload shape, so a row without a title threw inside the debounce
 * and left the previous suggestions on screen.
 */
export function parseSimilar(payload: unknown, typedTitle: string): SimilarRow[] {
  if (typeof payload !== "object" || payload === null) return [];
  const rows = (payload as Record<string, unknown>).similar;
  if (!Array.isArray(rows)) return [];
  // Folded comparison: typing "configuracion" must exclude the
  // existing "Configuración" row, not prompt to vote on the exact
  // idea already typed with different accents/case. Punctuation
  // folds to a space too, so "dark-mode" excludes "Dark mode" and
  // "Dark mode!" dedupes against "dark mode" (matchesSearch
  // already splits queries on punctuation the same way).
  const foldTitle = (s: string) =>
    foldForSearch(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  const typed = foldTitle(typedTitle);
  const out: SimilarRow[] = [];
  const seen = new Set<string>();
  const seenTitles = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.title !== "string") continue;
    // Blank rows render as empty clickable cards, and a duplicated
    // id breaks React keys and double-renders the same idea. Ids
    // are trimmed: a padded id sent back on vote missed its doc.
    const id = r.id.trim();
    const title = cleanRowTitle(r.title, 140);
    if (!id || !title || seen.has(id)) continue;
    // Discarded ideas are private and the vote route rejects
    // them (parseSuggestions already drops them): prompting to
    // vote on one cleared the draft and then errored.
    if (canonicalStatus(r.status) === "discarded") continue;
    const foldedTitle = foldTitle(title);
    if (foldedTitle === typed || seenTitles.has(foldedTitle)) continue;
    seen.add(id);
    seenTitles.add(foldedTitle);
    out.push({ id, title, votes: rowVotes(r.votes) });
    // Server returns at most 3; cap defensively so a malformed
    // payload cannot render an unbounded list in the embed.
    if (out.length >= 10) break;
  }
  return out;
}

/** Changelog date label; "" for missing/invalid instead of "Invalid Date". */
export function formatEntryDate(iso: string, lang: "en" | "es"): string {
  // Canonicalise through toISO: parsing the raw payload string
  // rolled an impossible Feb 30 over to Mar 2.
  const canonical = toISO(iso);
  const d = new Date(canonical);
  if (!canonical || Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(lang === "es" ? "es-ES" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function rowVotes(v: unknown): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n)
    ? Math.min(MAX_VOTES, Math.max(0, Math.floor(n)))
    : 0;
}

/**
 * Suggestion rows from the public API, minus malformed entries. The
 * widget trusted the payload shape, so a row with a missing title
 * crashed board search (foldForSearch(undefined)) and a duplicated
 * id broke React keys; parseSimilar already defended its endpoint,
 * the board/roadmap endpoints did not.
 */
export function parseSuggestions(payload: unknown): Suggestion[] {
  if (typeof payload !== "object" || payload === null) return [];
  const rows = (payload as Record<string, unknown>).suggestions;
  if (!Array.isArray(rows)) return [];
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.title !== "string") continue;
    const id = r.id.trim();
    const title = cleanRowTitle(r.title, 140);
    if (!id || !title || seen.has(id)) continue;
    // Discarded ideas are private: the server filters them and the
    // vote route rejects them, so a row that reached the widget
    // must not render (or be votable) either.
    if (canonicalStatus(r.status) === "discarded") continue;
    seen.add(id);
    out.push({
      id,
      project_id: typeof r.project_id === "string" ? r.project_id.trim() : "",
      // Mirror the server caps (public-rows.ts): title 140,
      // description 2000. The widget trusted payload lengths.
      title,
      description:
        typeof r.description === "string" ? cleanRowBody(r.description, 2000) : "",
      status: canonicalStatus(r.status) ?? "open",
      votes: rowVotes(r.votes),
      created_at: typeof r.created_at === "string" ? r.created_at.trim() : "",
    });
    // Server lists at most 200; bound rendering work in the embed.
    if (out.length >= 200) break;
  }
  return out;
}

/** Changelog rows from the public API, same defence as parseSuggestions. */
export function parseEntries(
  payload: unknown,
  now: number = Date.now()
): ChangelogEntry[] {
  if (typeof payload !== "object" || payload === null) return [];
  const rows = (payload as Record<string, unknown>).entries;
  if (!Array.isArray(rows)) return [];
  const out: ChangelogEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.title !== "string") continue;
    const id = r.id.trim();
    const title = cleanRowTitle(r.title, 140);
    if (!id || !title || seen.has(id)) continue;
    // Future-dated entries are unreleased news: the server filters
    // them (isPublished) and countUnread ignores them, but a row
    // that reached the widget still rendered in the News tab.
    // Undated/invalid dates stay visible, sorted last server-side.
    const publishedAt =
      typeof r.published_at === "string" ? r.published_at.trim() : "";
    const publishedMs = Date.parse(publishedAt);
    if (Number.isFinite(publishedMs) && publishedMs > now) continue;
    seen.add(id);
    out.push({
      id,
      project_id: typeof r.project_id === "string" ? r.project_id.trim() : "",
      title,
      body: typeof r.body === "string" ? cleanRowBody(r.body, 5000) : "",
      suggestion_id:
        typeof r.suggestion_id === "string" && r.suggestion_id.trim()
          ? r.suggestion_id.trim()
          : null,
      published_at: publishedAt,
    });
    // Server lists at most 50 changelog entries.
    if (out.length >= 50) break;
  }
  return out;
}

export interface WidgetCfg {
  accent_color: string;
  widget_position: string;
  theme: string;
  language: Lang;
  hide_badge: boolean;
  name: string;
}

/**
 * Widget config from the API (or embed init params), normalised.
 * The widget trusted the payload: a non-string name crashed React
 * rendering, and any accent string flowed into style.background.
 * The loader already normalises its copy; the iframe did not.
 */
export function normalizeWidgetCfg(raw: unknown): WidgetCfg {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  // Hand-edited case/padding (" Dark ", " #0af ", hide_badge
  // "true") is the same config; strict equality silently reverted
  // each to the default (project.ts normalises the same way).
  const accent = typeof r.accent_color === "string" ? r.accent_color.trim() : "";
  const position = canonicalPosition(r.widget_position);
  const theme = canonicalTheme(r.theme);
  const name = typeof r.name === "string" ? cleanWidgetName(r.name) : "";
  return {
    accent_color: normalizeAccentColor(accent) ?? "#111111",
    widget_position: position ?? "bottom-right",
    theme: theme ?? "light",
    language: normalizeLang(typeof r.language === "string" ? r.language : null),
    hide_badge: parseHideBadge(r.hide_badge) ?? false,
    // Grapheme cap, not slice(0, 80): UTF-16 slicing cut an emoji
    // at the boundary into a lone surrogate in the widget header
    // (project.ts already caps this way server-side).
    name: name ? capGraphemes(name, 80) : "Feedback",
  };
}

/**
 * Fetched project config with explicit embed overrides applied.
 * The loader passes data-feedloop-theme/lang overrides in the
 * iframe URL, but load() replaced the whole config with the
 * fetched one, so an override flashed on first paint and then
 * reverted to the project settings. Only fields actually present
 * (and valid) in the override win; the rest keep fetched values.
 */
export function mergeWidgetCfg(
  fetched: unknown,
  overrides: Record<string, unknown>
): WidgetCfg {
  const cfg = normalizeWidgetCfg(fetched);
  // Canonicalise overrides the same way normalizeWidgetCfg does:
  // strict comparison lost hand-written iframe-URL overrides
  // (?theme=Dark&lang=spanish&hide_badge=true) to the fetched config.
  const theme = canonicalTheme(overrides.theme);
  if (theme) cfg.theme = theme;
  const position = canonicalPosition(overrides.widget_position);
  if (position) cfg.widget_position = position;
  const accent =
    typeof overrides.accent_color === "string" ? overrides.accent_color.trim() : "";
  const accentColor = normalizeAccentColor(accent);
  if (accentColor) cfg.accent_color = accentColor;
  if (typeof overrides.language === "string") {
    const primary = overrides.language.trim().toLowerCase().split(/[-_\s(]/)[0];
    if (
      primary === "en" || primary === "eng" || primary === "english" ||
      primary === "ingles" || primary === "inglés"
    ) {
      cfg.language = "en";
    }
    if (
      primary === "es" || primary === "esp" || primary === "spa" || primary === "spanish" ||
      primary === "español" || primary === "espanol" || primary === "castellano"
    ) {
      cfg.language = "es";
    }
  }
  const hideBadge = parseHideBadge(overrides.hide_badge);
  if (hideBadge !== null) cfg.hide_badge = hideBadge;
  if (typeof overrides.name === "string") {
    const name = cleanWidgetName(overrides.name);
    if (name) cfg.name = capGraphemes(name, 80);
  }
  return cfg;
}

/** One-line header name: controls/bidi stripped, whitespace collapsed. */
function cleanWidgetName(name: string): string {
  // Reuse stripInvisible (the row-text cleaner) instead of a second,
  // weaker strip list: a name of only fillers/tag characters
  // stayed truthy and rendered a blank header instead of the
  // "Feedback" fallback. Collapse after stripping so an invisible
  // between two spaces does not leave a double space.
  const cleaned = stripInvisible(name).replace(/\s+/g, " ").trim();
  // Punctuation-only names render as a meaningless header; treat
  // as absent so the "Feedback" fallback / fetched name wins.
  return /[\p{L}\p{N}\p{S}]/u.test(cleaned) ? cleaned : "";
}

/** Boolean flag in boolean or string ("true"/"yes"/"on"/"false"/"no"/"off") form. */
function parseHideBadge(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (v === 1) return true;
  if (v === 0) return false;
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  return null;
}

/**
 * Whether a suggestion submit actually succeeded. The widget only
 * checked `payload.error`, so a non-2xx response with a non-JSON or
 * error-less body (proxy HTML, empty 500) cleared the form and
 * showed "thanks" for a suggestion that was never stored.
 */
export function submitSucceeded(ok: boolean, payload: unknown): boolean {
  if (!ok) return false;
  // Arrays included: an array body has no error/ok fields, so it
  // read as success and cleared the form (sectionJson rejects
  // array bodies for the same reason).
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const p = payload as Record<string, unknown>;
  // An explicit ok:false is a failure even without an error field.
  return !p.error && !isExplicitFalse(p.ok);
}

function capGraphemes(text: string, max: number): string {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const parts = Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (x) => x.segment)
    : Array.from(text);
  return parts.slice(0, max).join("");
}

/** Hex accent without alpha (#rgba/#rrggbbaa drop it), or null. */
function normalizeAccentColor(accent: string): string | null {
  // Bare hex ("0af") counts too, like the server.
  if (!/^#?(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(accent)) {
    // rgb()/rgba() accents canonicalise like the server does.
    const m =
      /^rgba?\(\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)\s*[, ]\s*(-?[\d.]+%?)(?:\s*[,/]\s*-?[\d.]+%?)?\s*\)$/i.exec(
        accent
      );
    if (!m) return null;
    const channel = (raw: string): number => {
      const n = raw.endsWith("%") ? (parseFloat(raw) / 100) * 255 : parseFloat(raw);
      return Math.min(255, Math.max(0, Math.round(n)));
    };
    return `#${[m[1], m[2], m[3]]
      .map((c) => channel(c).toString(16).padStart(2, "0"))
      .join("")}`;
  }
  const hex = accent.replace(/^#/, "");
  // Keep the short form the widget already rendered; only alpha goes.
  return `#${hex.length === 4 ? hex.slice(0, 3) : hex.slice(0, 6)}`;
}

/** "dark", "dark_mode", "DarkMode" -> "dark" (likewise light), else null. */
function canonicalTheme(v: unknown): "light" | "dark" | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "dark" || s === "darkmode") return "dark";
  if (s === "light" || s === "lightmode") return "light";
  return null;
}

/** Position spellings ("bottom_left", "bottomLeft", "bottom.left") -> canonical, else null. */
function canonicalPosition(v: unknown): "bottom-right" | "bottom-left" | null {
  if (typeof v !== "string") return null;
  const s = v
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s === "bottomleft") return "bottom-left";
  if (s === "bottomright") return "bottom-right";
  return s === "bottom-left" || s === "bottom-right" ? s : null;
}

/** Explicit failure flag: false, "false", or numeric/stringly 0. */
function isExplicitFalse(v: unknown): boolean {
  if (v === false || v === 0) return true;
  if (typeof v !== "string") return false;
  const s = v.trim().toLowerCase();
  return s === "false" || s === "0";
}
