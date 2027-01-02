/**
 * Pure helpers for the public API routes.
 *
 * Kept free of Next.js / Firebase imports so they can be unit-tested
 * directly with `node --test` (see tests/). Route-facing wrappers
 * (request parsing, JSON responses, project lookup) live in
 * public-api.ts.
 */
import { foldForSearch } from "./fold.ts";

export interface RateBucket {
  count: number;
  reset: number;
}

export type RateBuckets = Map<string, RateBucket>;

const lastSweepAt = new WeakMap<RateBuckets, number>();

/** Sweep expired buckets once the map grows past this many entries. */
export const RATE_BUCKET_SWEEP_AT = 1024;
/** Hard cap on tracked buckets, so memory stays bounded under IP churn. */
export const RATE_BUCKET_MAX = 10_000;

/**
 * Fixed-window rate limit check against a caller-owned bucket map.
 * Returns true when the request is allowed. `now` is injectable so
 * tests can advance time without waiting.
 *
 * The map is self-cleaning: expired buckets are swept once it grows
 * past RATE_BUCKET_SWEEP_AT, and if it still exceeds RATE_BUCKET_MAX
 * (many distinct IPs inside one window) the oldest buckets are
 * evicted. Eviction slightly weakens limiting for the evicted keys
 * under a flood, which is preferable to unbounded memory growth on a
 * long-lived server instance.
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the window resets (0 when allowed), for Retry-After. */
  retryAfterSeconds: number;
}

export function checkRateLimit(
  buckets: RateBuckets,
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): RateLimitResult {
  // Sweep at most once per window so a large map does not turn every
  // request into an O(n) scan.
  if (
    buckets.size >= RATE_BUCKET_SWEEP_AT &&
    now - (lastSweepAt.get(buckets) ?? 0) >= windowMs
  ) {
    lastSweepAt.set(buckets, now);
    for (const [k, v] of buckets) {
      if (now >= v.reset) buckets.delete(k);
    }
  }
  if (!buckets.has(key) && buckets.size >= RATE_BUCKET_MAX) {
    // Evict oldest-first (Map keeps insertion order) to stay bounded.
    for (const k of buckets.keys()) {
      if (buckets.size < RATE_BUCKET_MAX) break;
      buckets.delete(k);
    }
  }
  const b = buckets.get(key);
  if (!b || now >= b.reset) {
    // Delete first: set() on an existing key keeps its old insertion
    // slot, so a just-refreshed bucket stayed at the front of the
    // eviction queue and was the next one dropped under IP churn.
    buckets.delete(key);
    buckets.set(key, { count: 1, reset: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  b.count += 1;
  if (b.count <= max) return { allowed: true, retryAfterSeconds: 0 };
  return {
    allowed: false,
    // Cap at one window: a backwards clock jump left reset far
    // in the future and Retry-After told clients to wait an
    // hour for a one-minute window.
    retryAfterSeconds: Math.min(
      Math.ceil(windowMs / 1000),
      Math.max(1, Math.ceil((b.reset - now) / 1000))
    ),
  };
}

export function rateLimitBucket(
  buckets: RateBuckets,
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): boolean {
  return checkRateLimit(buckets, key, max, windowMs, now).allowed;
}

const BANNED = [
  "viagra", "cialis", "casino", "porn", "xxx", "crypto giveaway",
  "free money", "make money fast",
];

// Match banned terms as whole words (optional plural "s"), not as
// substrings: "Add XXXL size" or a word merely containing a banned
// string is a legitimate suggestion, not spam.
const BANNED_RES = BANNED.map((w) => {
  // Separators between words are interchangeable to a spammer:
  // "free-money", "crypto_giveaway", "free.money" and
  // "free/money" evaded narrower joins, and deleting the
  // separator entirely ("freemoney") evaded all of them. Each
  // letter may also be stretched ("viiagra", "casinooo"): one
  // extra letter evaded the exact spelling. The whole-word
  // boundaries still protect longer real words, and "xxx" keeps
  // its three-x minimum so an "X integration" request passes.
  const body =
    w === "xxx"
      ? "x{3,}"
      : [...w]
          .map((c) => (c === " " ? "[\\s_.\\-/+|]*" : `${c}+`))
          .join("");
  return new RegExp(`(?<![a-z0-9])${body}(?:s)?(?![a-z0-9])`);
});

export function looksSpam(text: string): boolean {
  // Fold accents and strip zero-width characters first: "víagra"
  // and "via\u200bgra" are the same spam with a costume on.
  const t = foldForSearch(text).replace(/[\u200b-\u200d\ufeff]/g, "");
  // Repeated letters (aaaaaaaaaa) read as junk; repeated punctuation
  // or digits ("Loading..........", "error 0000000000") often do not.
  if (/([a-z])\1{9,}/.test(t)) return true;
  // Bare link drops, with or without a scheme: "www.cheap.example"
  // sailed past the https?:// check. A longer suggestion that merely
  // mentions a link (a docs URL in a real request) still passes.
  if (/(?:https?:\/\/|(?<![a-z0-9])www\.[a-z0-9-]+\.[a-z]{2,})/.test(t) && t.length < 60) return true;
  // Leetspeak is the same banned term with digits swapped in
  // ("v1agra", "c@sino", "free m0ney"); check a de-leeted copy too.
  // Only the banned-term check uses it, so "2fa" / "mp3" in a real
  // suggestion are unaffected unless they spell a banned word.
  const deLeeted = t.replace(/[013457@$]/g, (c) =>
    ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s" })[c] ?? c
  );
  // Cyrillic/Greek homoglyphs ("vi\u0430gra", "c\u0430sin\u03bf")
  // and dotted single letters ("v.i.a.g.r.a") are the same terms;
  // check a normalised copy. Only the banned-term check uses it,
  // so ordinary non-Latin suggestions are unaffected unless they
  // spell a banned word in lookalikes.
  const HOMOGLYPHS: Record<string, string> = {
    "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p",
    "\u0441": "c", "\u0443": "y", "\u0445": "x", "\u0456": "i",
    "\u0458": "j", "\u0455": "s", "\u04bb": "h", "\u03b1": "a",
    "\u03bf": "o", "\u03c1": "p", "\u03c4": "t", "\u03c5": "u",
    "\u03c7": "x", "\u03b9": "i", "\u03ba": "k", "\u03bd": "v",
  };
  const normalised = deLeeted
    .replace(/[\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u04bb\u03b1\u03bf\u03c1\u03c4\u03c5\u03c7\u03b9\u03ba\u03bd]/g,
      (c) => HOMOGLYPHS[c] ?? c)
    // Emoji between letters ("via💊gra") are the same term; drop
    // pictographs (plus skin-tone modifiers / variation selectors
    // that would otherwise remain as separators) in this copy only.
    .replace(/\p{Extended_Pictographic}|[\u{1f3fb}-\u{1f3ff}\ufe0f]/gu, "")
    // Separator-spelled single letters ("v.i.a.g.r.a", "v_i_a_g_r_a",
    // "v i a g r a") are the same term; dotted was handled, the
    // underscore/hyphen/space forms were not.
    .replace(/(?<![a-z0-9])(?:[a-z][._ -]){2,}[a-z](?![a-z0-9])/g, (m) =>
      m.replace(/[._ -]/g, "")
    );
  return BANNED_RES.some((re) => re.test(t) || re.test(normalised));
}

/**
 * Trim and cap a user-supplied string at `max` characters.
 *
 * Counts grapheme clusters (what a reader sees as one character), not
 * UTF-16 code units: String.slice can cut an emoji in half and leave
 * a lone surrogate, which then breaks JSON encoding and Firestore
 * writes downstream. Falls back to code points where Intl.Segmenter
 * is unavailable.
 */
/** Grapheme clusters of a string; code points where Intl.Segmenter is unavailable. */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  return Segmenter
    ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment)
    : Array.from(text);
}

export function cleanStr(v: unknown, max: number): string {
  if (typeof v !== "string" || max <= 0) return "";
  // Blank fillers (Hangul/braille/Khmer fillers, halfwidth filler)
  // render as nothing: a body of only fillers stayed truthy and
  // rendered as an empty paragraph, and between words they are a
  // visual space, so they become one (cleanTitle relied on this
  // for titles; bodies need it too).
  const text = v.replace(/[\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]/g, " ");
  // Strip C0/C1 controls (keeping \n and \t for descriptions),
  // zero-width space / bidi marks and overrides, soft hyphen, word
  // joiner, invisible operators and tag characters (but not ZWNJ/ZWJ,
  // which real scripts and emoji sequences need): a title carrying
  // U+202E renders reversed on the board ("hello\u202egnp.exe"),
  // and stored control bytes break downstream consumers.
  const trimmed = text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2065\u2066-\u2069\ufeff\ufff0-\ufff8\ufff9-\ufffb\u{e0001}\u{e0020}-\u{e007f}]/gu, "")
    // Unpaired surrogates (JSON "\ud800" escapes from a visitor)
    // are not valid Unicode scalar values; stored, they break
    // UTF-8 encoding in Firestore writes and JSON responses.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .trim();
  if (trimmed.length <= max) return trimmed;
  // Re-trim: the cap can land inside a run of spaces ("ab   cdef"
  // capped at 4), leaving trailing whitespace the first trim removed.
  return graphemes(trimmed).slice(0, max).join("").trimEnd();
}

/**
 * One-line title: cleanStr plus whitespace collapsing. Titles are
 * rendered as single-line cards and matched against similar ideas,
 * so an embedded newline/tab (paste from a doc) must not survive;
 * descriptions keep their line breaks via cleanStr.
 */
export function cleanTitle(v: unknown, max: number): string {
  // Collapse after cleanStr strips invisibles (and turns blank
  // fillers into spaces), not before: a zero-width/bidi character
  // between two spaces otherwise left a double space in the
  // rendered title.
  const cleaned = cleanStr(v, max).replace(/\s+/g, " ").trim();
  // No letter, digit or symbol at all means nothing visible:
  // combining marks / variation selectors spaced apart counted as
  // graphemes and passed the title minimum as a blank card, and a
  // punctuation-only title is the same empty card.
  return /[\p{L}\p{N}\p{S}]/u.test(cleaned) ? cleaned : "";
}

/**
 * Visible character count, consistent with cleanStr's cap. The
 * suggestion title minimum used String.length (UTF-16 units), so a
 * two-emoji title measured 4 and passed the minimum of 3.
 */
export function graphemeLength(text: string): number {
  return graphemes(text).length;
}

/**
 * Cap form input at `max` grapheme clusters, preserving the text
 * exactly otherwise. HTML maxLength counts UTF-16 units, so the
 * 140-grapheme title limit stopped an emoji title at 70 emoji in
 * the form while the server accepts 140; unlike cleanStr this
 * must not trim or strip, or typing a trailing space breaks.
 */
export function capGraphemes(text: string, max: number): string {
  if (max <= 0) return "";
  const parts = graphemes(text);
  return parts.length <= max ? text : parts.slice(0, max).join("");
}

/**
 * CORS headers for the public API. The embed loader runs on the
 * customer's origin and fetches /config cross-origin from the
 * FeedLoop origin; without Access-Control-Allow-Origin the browser
 * blocks reading that response, so fresh config (accent, position,
 * language) never applied on real embeds. The key is public by
 * design and writes stay rate-limited/honeypotted, so "*" is right.
 */
export const PUBLIC_API_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

/** True for a plain JSON object body (not null, an array, or a scalar). */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Id field from a request body, trimmed. A padded suggestion_id
 * passed isValidDocId (spaces are legal in a Firestore doc id)
 * and then missed its document, answering unknown_suggestion
 * for a real idea; every other id path trims.
 */
export function cleanId(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export { isValidVoterId } from "./voter.ts";

/**
 * Firestore document ids must be non-empty, contain no "/", not be
 * "." / ".." or match the reserved __.*__ pattern, and fit in 1500
 * bytes. Passing an empty or slashed id to collection().doc() throws
 * synchronously, outside the vote route's transaction try/catch, so
 * validate before touching Firestore.
 */
export function isValidDocId(v: unknown): v is string {
  if (typeof v !== "string" || v.length === 0) return false;
  if (v.includes("/") || v === "." || v === "..") return false;
  if (/^__.*__$/.test(v)) return false;
  return new TextEncoder().encode(v).length <= 1500;
}

export { foldForSearch } from "./fold.ts";

// Words that appear in half of all suggestions; matching on them
// would surface unrelated ideas in the dedup prompt.
const SIMILAR_STOPWORDS = new Set([
  "the", "and", "for", "with", "please", "add", "this", "that",
  "una", "uno", "para", "con", "por", "los", "las", "del", "que",
  "anadir", "agregar", "quiero",
  // Generic request verbs match half the board and crowd the five
  // keyword slots out: "I want dark mode" searched want+dark+mode.
  "want", "need", "would", "like", "make", "using", "used", "able",
  "gustaria", "necesito", "pueda",
  // Generic question/function words, same crowding: "can we get
  // dark mode" searched can+get+dark+mode, "how does export work"
  // searched how+does+export+work.
  "can", "could", "should", "how", "does", "did", "has", "have", "had",
  "was", "were", "are", "get", "got", "will", "when", "where", "what",
  "why", "who", "which", "there", "their", "they", "them", "then",
  "than", "into", "from", "your", "our", "also", "just", "more",
  "most", "some", "any", "all", "not", "but", "very", "much", "many",
  "como", "cuando", "donde", "puedo", "puedes", "puede", "esto",
  "esta", "este", "estos", "estas", "eso", "esa", "mas", "muy",
  "tambien", "pero", "porque", "sin", "sobre", "entre", "hasta",
  "desde", "tiene", "tienen", "hay",
  // Negations and apostrophe-less contractions, same crowding:
  // "cannot export" / "wont load" searched cannot/wont first.
  "cannot", "dont", "cant", "wont", "isnt", "doesnt", "didnt",
  "couldnt", "shouldnt", "wouldnt", "hasnt", "havent", "werent",
  "aint",
  // Request framing, same crowding: "let's add dark mode" kept
  // "let" (the "'s" split off) and "you can export" kept "you".
  "let", "lets", "you",
]);

/** Two-letter ASCII words that are topics, not function words. */
const SHORT_TECH_WORDS = new Set([
  "ai", "ui", "ux", "ml", "db", "js", "ts", "qr", "ar", "vr", "xr", "os",
]);

/**
 * Keywords for the similar-ideas lookup. Three-letter words count
 * ("bug", "csv", "api" are real topics; the old >3 filter silently
 * returned no matches for "bug fix"), stopwords and duplicates are
 * dropped, and at most five words are kept.
 */
export function similarWords(query: string): string[] {
  // Unicode letters, not [a-z0-9]: a Cyrillic/Greek/Hindi title
  // tokenised to nothing, so the dedup prompt never fired for it.
  const words = foldForSearch(query)
    // "don't" split into "don" + "t" and the fragment took a
    // keyword slot (matching "Don…" titles); dropping the "n't"
    // leaves the stem ("do", "does", "could"), a stopword or too
    // short to keep. Curly/modifier apostrophes count too.
    .replace(/n['\u2019\u02bc]t(?![\p{L}])/gu, "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    // Two-character words count outside ASCII: 暗色 (dark) and 模式
    // (mode) are whole words, and the >=3 filter made the dedup
    // prompt unreachable for CJK titles. ASCII keeps >=3 so "to"
    // and "in" stay out, except two-letter tech terms that are
    // whole topics on a software board ("AI summaries" searched
    // only "summaries" and missed the existing "AI chat").
    .filter(
      (w) =>
        (w.length >= 3 ||
          (w.length === 2 && (/[^\x00-\x7f]/.test(w) || SHORT_TECH_WORDS.has(w)))) &&
        !SIMILAR_STOPWORDS.has(w)
    );
  return [...new Set(words)].slice(0, 5);
}

export function titleMatchesSimilar(title: string, words: string[]): boolean {
  // Word-prefix match, not substring: "api" used to match "capital"
  // and "rapid", surfacing unrelated ideas in the dedup prompt. A
  // prefix still matches while the user is mid-word ("dar" -> "dark").
  const tokens = foldForSearch(title)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  // Inflected query word against the base title token: prefix
  // matching alone meant "export" found "Exporting…" but typing
  // "exporting" never found "Export to CSV". Only a real suffix
  // (optionally after a doubled final consonant, "planning" /
  // "plan") counts, so "model" still does not match "mode".
  const inflected = (w: string, tok: string): boolean => {
    if (tok.length < 3 || !w.startsWith(tok)) return false;
    const rest = w.slice(tok.length);
    if (["s", "es", "ed", "ing", "er", "ers"].includes(rest)) return true;
    const last = tok[tok.length - 1];
    return rest === `${last}ing` || rest === `${last}ed` || rest === `${last}er`;
  };
  // Spanish gerund/participle against the infinitive title token
  // ("exportando"/"exportado" vs "Exportar"): neither is a prefix
  // of the other past "exporta", so the English suffix rule above
  // never fired. Equal stems after stripping a verb ending only,
  // with a 4+ stem so "solar" does not match "solado". Present
  // tense is the same shape ("no exportan…" vs "Exportar",
  // "aprenden" vs "Aprender"); the one-letter -a/-e/-o endings
  // need a 5+ stem, as short nouns share them ("casa"/"casar").
  // The -er/-ir family (-iendo/-ido, -en/-es, -er/-ir) allows a
  // 3-letter stem ("comiendo"/"comer", "viviendo"/"vivir"): those
  // endings are unambiguously verbal, unlike -ar/-ado, where the
  // 4+ guard keeps "solar" apart from "solado".
  const spanishStem = (w: string): string | null => {
    for (const [ending, minStem] of [
      ["iendo", 3], ["ando", 4], ["ados", 4], ["adas", 4],
      ["idos", 3], ["idas", 3], ["ado", 4], ["ada", 4],
      ["ido", 3], ["ida", 3],
      ["amos", 4], ["emos", 3], ["imos", 3],
      ["an", 4], ["en", 3], ["as", 4], ["es", 3],
      ["ar", 4], ["er", 3], ["ir", 3],
      ["a", 5], ["e", 5], ["o", 5],
    ] as const) {
      if (w.endsWith(ending) && w.length - ending.length >= minStem) {
        return w.slice(0, -ending.length);
      }
    }
    return null;
  };
  // English spelling changes the suffix rule cannot see: a silent
  // e drops before -ing/-ed ("hoping" vs "Hope", "closing" vs
  // "Close") and y becomes i before -es/-ed ("categories" vs
  // "Category", "applied" vs "Apply"), so neither form is a
  // prefix of the other. Derive the candidate base forms and
  // require an exact token match; a doubled final consonant
  // ("hopping") means the base is "hop", never "hope".
  const derivedBases = (w: string): Set<string> => {
    const out = new Set<string>();
    if (w.length > 4 && (w.endsWith("ies") || w.endsWith("ied"))) {
      out.add(`${w.slice(0, -3)}y`);
    }
    for (const suffix of ["ing", "est", "ed", "er"]) {
      if (!w.endsWith(suffix)) continue;
      const stem = w.slice(0, -suffix.length);
      if (stem.length < 3) continue;
      const last = stem[stem.length - 1];
      if (last === stem[stem.length - 2] && !"aeiou".includes(last)) {
        out.add(stem.slice(0, -1));
      } else {
        out.add(stem);
        out.add(`${stem}e`);
      }
    }
    return out;
  };
  return words.some(
    (w) =>
      tokens.some(
        (tok) =>
          // Short ASCII keywords match whole tokens only: prefix
          // matching let "ai" match "aid" and "ui" match "build".
          // Two-character CJK words keep prefix matching, as a
          // title token is often the whole compound (暗色模式).
          (w.length === 2 && /^[\x00-\x7f]+$/.test(w)
            ? tok === w
            : tok.startsWith(w)) ||
          inflected(w, tok) ||
          derivedBases(w).has(tok) ||
          (spanishStem(w) !== null && spanishStem(w) === spanishStem(tok))
      ) ||
      // Compound query word against spaced title words: "darkmode"
      // is a prefix of neither "dark" nor "mode", so the dedup
      // prompt never fired. Exact join of whole consecutive tokens
      // only, so "model" does not match "mode later" mid-boundary.
      tokens.some((_, i) => {
        let joined = "";
        for (let j = i; j < tokens.length && joined.length < w.length; j++) {
          joined += tokens[j];
          if (j > i && joined === w) return true;
        }
        return false;
      })
  );
}

/**
 * Pragmatic email validation for the optional voter email. The old
 * /^[^\s@]+@[^\s@]+\.[^\s@]+$/ accepted "a@b..c", "..@x.com" and
 * "a@b.c". This checks the parts that matter for deliverability
 * (one @, dotted local part without leading/trailing/consecutive
 * dots, hyphen-safe domain labels, alphabetic TLD of 2+) without
 * rejecting plus-addressing or subdomains. Callers must reject
 * over-long input rather than truncating it into a different
 * address, which cleanStr used to do at 160 characters.
 */
export function isValidEmail(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const email = v.trim();
  if (email.length < 3 || email.length > 254) return false;
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (local.length === 0 || local.length > 64) return false;
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return false;
  }
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    // DNS labels are at most 63 characters; longer can never resolve.
    if (label.length > 63) return false;
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
  }
  // Alphabetic TLD, or a punycode TLD (xn--p1ai for .рф): the
  // alphabetic-only check rejected every internationalised domain
  // in its stored/sent form.
  return /^(?:[A-Za-z]{2,}|xn--[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)$/i.test(
    labels[labels.length - 1]
  );
}

/**
 * Vote action from the request body. An omitted action defaults to
 * "up" (older embeds may not send the field), but a present value
 * that is neither "up" nor "down" returns null so the route can
 * reject it: previously `action === "down" ? "down" : "up"` turned
 * a typo like "dwon" into an upvote, the opposite of the intent.
 */
export function parseVoteAction(v: unknown): "up" | "down" | null {
  if (v === undefined) return "up";
  if (v === "up" || v === "down") return v;
  return null;
}

/**
 * True for a JSON request Content-Type. The POST routes parsed the
 * body as JSON whatever the header said, so a `text/plain` body —
 * a CORS simple request that needs no preflight — let any website
 * submit suggestions/votes from a visitor's browser and IP.
 * Requiring a JSON media type forces a preflight cross-origin.
 */
export function isJsonContentType(v: string | null | undefined): boolean {
  if (!v) return false;
  const mediaType = v.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json" || /^application\/[a-z0-9!#$&^_.+-]+\+json$/.test(mediaType);
}

/**
 * Cap on a declared JSON request body. The largest legitimate body
 * is a suggestion (140-grapheme title + 2000-grapheme description,
 * worst case escaped emoji), well under this; without a cap
 * req.json() buffered a multi-megabyte body whole before cleanStr
 * ever truncated the fields.
 */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

export function contentLengthExceeds(
  v: string | null | undefined,
  max: number = MAX_JSON_BODY_BYTES
): boolean {
  if (!v || !/^\d+$/.test(v.trim())) return false;
  return Number(v.trim()) > max;
}

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; error: "body_too_large" | "bad_json" };

/**
 * Read and parse a JSON request body, capping the actual bytes.
 * The Content-Length check alone left chunked bodies (no declared
 * length) to req.json(), which buffers however many megabytes the
 * sender streams before any field validation runs. Stops reading
 * as soon as the cap is crossed; a multi-byte character split
 * across chunks decodes via the streaming TextDecoder.
 */
export async function readJsonBody(
  body:
    | AsyncIterable<Uint8Array>
    | ReadableStream<Uint8Array>
    | null
    | undefined,
  max: number = MAX_JSON_BODY_BYTES
): Promise<JsonBodyResult> {
  if (!body) return { ok: false, error: "bad_json" };
  // fatal: the default decoder replaces undecodable bytes with
  // U+FFFD, so a raw 0xFF inside a title parsed "fine" and the
  // corrupted text was stored instead of rejected as bad_json.
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  const take = (chunk: Uint8Array): boolean => {
    bytes += chunk.byteLength;
    if (bytes > max) return false;
    text += decoder.decode(chunk, { stream: true });
    return true;
  };
  try {
    if (Symbol.asyncIterator in body) {
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        if (!take(chunk)) return { ok: false, error: "body_too_large" };
      }
    } else {
      // DOM lib types lack async iteration on ReadableStream; the
      // reader loop is the portable path for req.body.
      const reader = (body as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && !take(value)) {
          await reader.cancel().catch(() => {});
          return { ok: false, error: "body_too_large" };
        }
      }
    }
  } catch {
    return { ok: false, error: "bad_json" };
  }
  try {
    // Flush: a truncated multi-byte sequence at the end throws
    // here under the fatal decoder, outside the read loop above.
    text += decoder.decode();
  } catch {
    return { ok: false, error: "bad_json" };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, error: "bad_json" };
  }
}

/**
 * Rate-limit identity for a request, from the proxy headers. The
 * deployment sits behind a platform proxy (Vercel/Render), which
 * sets x-real-ip / x-forwarded-for; the first usable forwarded
 * entry wins. Empty and literal "unknown" entries are skipped
 * (they bucketed unrelated callers together), and case, brackets
 * and a port suffix are normalised so one address cannot split
 * itself across buckets ("FE80::1" vs "[fe80::1]:443").
 */
export function clientIp(
  forwardedFor: string | null | undefined,
  realIp: string | null | undefined
): string {
  const candidates = [
    ...(realIp ? [realIp] : []),
    ...(forwardedFor ? forwardedFor.split(",") : []),
  ];
  for (const raw of candidates) {
    const ip = normalizeIp(raw);
    if (ip) return ip;
  }
  return "unknown";
}

function normalizeIp(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (!ip || ip === "unknown") return "";
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end <= 0) return "";
    // Only an optional :port may follow the bracket; "[fe80::1]x"
    // is garbage, not an address with a suffix to ignore.
    const rest = ip.slice(end + 1);
    if (rest !== "" && !/^:\d+$/.test(rest)) return "";
    ip = ip.slice(1, end);
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}\.?:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(":"));
  }
  // One trailing root dot on a dotted quad ("1.2.3.4.", also the
  // tail of "::ffff:1.2.3.4.") is the same address, as hostname
  // parsers emit it; without this it fell into the shared
  // "unknown" bucket. A double dot stays garbage.
  ip = ip.replace(/(\d{1,3}(?:\.\d{1,3}){3})\.$/, "$1");
  // Only real IP shapes may bucket: a rotating garbage header value
  // otherwise minted a fresh rate-limit bucket per request, and
  // equivalent forms (leading-zero IPv4, IPv6 zone id) split one
  // caller across buckets.
  const v4 = parseIpv4(ip);
  if (v4) return v4.join(".");
  if (ip.includes(":")) return canonicalIpv6(ip.split("%")[0]);
  return "";
}

function parseIpv4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o <= 255) ? octets : null;
}

/**
 * Canonical IPv6 text, or "" when invalid. The previous check
 * accepted any hex/colon string (":::", nine groups), so rotating
 * garbage minted buckets, and spellings like fe80:0001::1 vs
 * fe80:1::1 split one caller across buckets. Parse to eight groups
 * and re-emit compressed, keeping the dotted tail for the
 * IPv4-mapped form.
 */
function canonicalIpv6(ip: string): string {
  const halves = ip.split("::");
  if (halves.length > 2) return "";
  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const parts = side.split(":");
    const groups: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.includes(".")) {
        // Embedded IPv4 is only legal as the final 32 bits.
        if (i !== parts.length - 1) return null;
        const octets = parseIpv4(part);
        if (!octets) return null;
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else if (/^[0-9a-f]{1,4}$/.test(part)) {
        groups.push(parseInt(part, 16));
      } else {
        return null;
      }
    }
    return groups;
  };
  const head = parseSide(halves[0]);
  const tail = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!head || !tail) return "";
  let groups: number[];
  if (halves.length === 2) {
    // "::" must stand for at least one group of zeros.
    if (head.length + tail.length > 7) return "";
    groups = [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail];
  } else {
    if (head.length !== 8) return "";
    groups = head;
  }
  const mapped =
    groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) {
    // Plain IPv4, not ::ffff:a.b.c.d: the same caller in the two
    // spellings must share one rate-limit bucket.
    return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
  }
  // Longest run of 2+ zero groups compresses to "::" (first wins).
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > bestLen) { bestStart = i; bestLen = j - i; }
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (bestLen < 2) return hex.join(":");
  return `${hex.slice(0, bestStart).join(":")}::${hex.slice(bestStart + bestLen).join(":")}`;
}

/**
 * Vote document id for one suggestion+voter, or null when the joined
 * id exceeds Firestore's 1500-byte doc-id limit. Each part passed
 * its own validation, but a near-limit suggestion id plus a voter id
 * overflowed the join and collection().doc() threw outside the vote
 * route's transaction try/catch (HTML 500, not bad_suggestion).
 * The shape is unchanged for existing votes.
 */
export function voteDocId(suggestionId: string, voterId: string): string | null {
  const id = `${suggestionId}_${voterId}`;
  // The join itself can land on the reserved __.*__ pattern even
  // when each part is legal alone ("__abc" + "xyz__").
  if (/^__.*__$/.test(id)) return null;
  return new TextEncoder().encode(id).length <= 1500 ? id : null;
}

/**
 * Canonical voter email for storage: trimmed and lowercased, so
 * "User@Example.com" and "user@example.com" do not become two
 * close-the-loop recipients for the same person. Validation stays
 * isValidEmail's job; this only normalises.
 */
export function normalizeEmail(v: unknown): string {
  if (typeof v !== "string") return "";
  const email = v.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return email;
  // Internationalised domains (a@münchen.de) were rejected by the
  // ASCII domain-label check; the punycode form is what DNS/mail
  // use, and canonicalising here makes the unicode and punycode
  // spellings one recipient. URL's hostname parser does IDNA, but
  // it also silently drops a port/path/query ("a@example.com:25"
  // became the valid a@example.com), so only a bare domain may go
  // through it; anything else stays as-is for isValidEmail to reject.
  // Repeated trailing root dots are the same copy-paste artefact
  // as one; stripping only one left "a@example.com." invalid.
  const rawDomain = email.slice(at + 1).replace(/\.+$/, "");
  if (/[\s/?#:%[\]\\]/.test(rawDomain)) return email;
  try {
    const domain = new URL(`http://${rawDomain}`).hostname;
    return domain ? `${email.slice(0, at)}@${domain}` : email;
  } catch {
    return email;
  }
}

/**
 * Optional voter email from a request body. Absent/null/blank is
 * fine (the field is optional), but a present non-string value
 * (number, object) must reject: normalizeEmail returned "" for
 * it, so the suggestion was accepted with the email silently
 * dropped and the voter believed they would be notified.
 */
export function parseOptionalEmail(
  v: unknown
): { ok: true; email: string } | { ok: false; email: "" } {
  if (v === undefined || v === null) return { ok: true, email: "" };
  if (typeof v !== "string") return { ok: false, email: "" };
  const email = normalizeEmail(v);
  if (!email) return { ok: true, email: "" };
  return isValidEmail(email) ? { ok: true, email } : { ok: false, email: "" };
}

/**
 * Canonical project public key, or null when malformed. Keys are
 * generated as pk_ + lowercase hex, but a key copied with
 * surrounding space (snippet attribute, iframe URL) or uppercased
 * in transit failed the strict shape check and every public route
 * answered unknown_project for a real project.
 */
export function normalizePublicKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let key = v.trim();
  // One matching pair of surrounding quotes, as copied from a
  // .env/JSON config or docs snippet ('"pk_..."', curly quotes
  // included); mismatched or doubled quotes stay malformed.
  const closing: Record<string, string> = { '"': '"', "'": "'", "\u201c": "\u201d" };
  if (key.length >= 2 && closing[key[0]] === key[key.length - 1]) {
    key = key.slice(1, -1).trim();
  }
  // Keys are hex and underscore only, so whitespace inside one
  // is a copy artefact (snippet wrapped across lines in a doc).
  key = key.replace(/\s+/g, "").toLowerCase();
  return /^pk_[0-9a-f]{16,64}$/.test(key) ? key : null;
}

/**
 * True when the honeypot field carries a real bot fill. Browser
 * autofill can drop whitespace into the hidden field; a truthiness
 * check then answered fake success and silently discarded a real
 * suggestion. Non-string truthy values are still a bot fill.
 */
export function isHoneypotTripped(v: unknown): boolean {
  if (typeof v === "string") return v.trim() !== "";
  return Boolean(v);
}
