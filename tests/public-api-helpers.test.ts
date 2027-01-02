import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanStr,
  cleanTitle,
  looksSpam,
  rateLimitBucket,
  RATE_BUCKET_MAX,
  RATE_BUCKET_SWEEP_AT,
  type RateBuckets,
} from "../src/lib/public-api-helpers.ts";

test("rateLimitBucket allows up to max requests per window, then blocks", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  assert.equal(rateLimitBucket(buckets, "vote:1.2.3.4", 3, 60_000, t0), true);
  assert.equal(rateLimitBucket(buckets, "vote:1.2.3.4", 3, 60_000, t0 + 1), true);
  assert.equal(rateLimitBucket(buckets, "vote:1.2.3.4", 3, 60_000, t0 + 2), true);
  assert.equal(rateLimitBucket(buckets, "vote:1.2.3.4", 3, 60_000, t0 + 3), false);
});

test("rateLimitBucket resets after the window and tracks keys separately", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0), true);
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0 + 1), false);
  assert.equal(rateLimitBucket(buckets, "b", 1, 60_000, t0 + 1), true);
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0 + 60_001), true);
});

test("rateLimitBucket opens a new window exactly at the reset instant", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0), true);
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0 + 59_999), false);
  // The window is [t0, t0 + windowMs): at reset it has expired.
  assert.equal(rateLimitBucket(buckets, "a", 1, 60_000, t0 + 60_000), true);
});

test("looksSpam sees through zero-width and accented evasion", () => {
  assert.equal(looksSpam("cheap via\u200bgra here"), true);
  assert.equal(looksSpam("cheap víagra here"), true);
  assert.equal(looksSpam("free\u00a0money now"), true);
});

test("looksSpam flags banned terms, repeated characters and bare links", () => {
  assert.equal(looksSpam("cheap viagra here"), true);
  assert.equal(looksSpam("aaaaaaaaaa"), true);
  assert.equal(looksSpam("see https://example.com"), true);
  assert.equal(looksSpam("Please add dark mode to the dashboard"), false);
  assert.equal(
    looksSpam(
      "Our docs at https://example.com/docs explain the export flow, but the button is missing"
    ),
    false
  );
});

test("cleanStr trims, caps length and rejects non-strings", () => {
  assert.equal(cleanStr("  hello  ", 140), "hello");
  assert.equal(cleanStr("abcdef", 3), "abc");
  assert.equal(cleanStr(undefined, 140), "");
  assert.equal(cleanStr(42, 140), "");
  assert.equal(cleanStr(null, 140), "");
  // Capping must not leave trailing whitespace the trim removed.
  assert.equal(cleanStr("ab   cdef", 4), "ab");
  assert.equal(cleanStr("hello world", 6), "hello");
});

test("rateLimitBucket sweeps expired buckets instead of leaking them", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  for (let i = 0; i < RATE_BUCKET_SWEEP_AT + 10; i++) {
    rateLimitBucket(buckets, `ip-${i}`, 5, 60_000, t0);
  }
  assert.equal(buckets.size, RATE_BUCKET_SWEEP_AT + 10);
  // Long after every window expired, one new request triggers the sweep.
  rateLimitBucket(buckets, "fresh", 5, 60_000, t0 + 3_600_000);
  assert.equal(buckets.size, 1);
  assert.equal(buckets.has("fresh"), true);
});

test("rateLimitBucket caps total buckets under distinct-IP churn", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  for (let i = 0; i < RATE_BUCKET_MAX + 500; i++) {
    rateLimitBucket(buckets, `ip-${i}`, 5, 60_000, t0);
  }
  assert.ok(buckets.size <= RATE_BUCKET_MAX, `size ${buckets.size} exceeds cap`);
  // The most recent keys survive eviction.
  assert.equal(buckets.has(`ip-${RATE_BUCKET_MAX + 499}`), true);
});

test("cleanStr never splits an emoji into a lone surrogate", () => {
  // 139 ascii chars + emoji: a UTF-16 slice(0, 140) cuts the emoji in half.
  const out = cleanStr("a".repeat(139) + "\u{1F600}b", 140);
  assert.equal(out, "a".repeat(139) + "\u{1F600}");
  assert.doesNotMatch(out, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test("cleanStr counts grapheme clusters, not code units", () => {
  // Family emoji is one grapheme made of several code points.
  assert.equal(cleanStr("\u{1F468}\u200D\u{1F469}\u200D\u{1F467} family", 1), "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}");
  assert.equal(cleanStr("hello", 0), "");
});

test("looksSpam does not flag banned substrings inside real words", () => {
  assert.equal(looksSpam("Add XXXL size option please"), false);
  assert.equal(looksSpam("Loading.......... takes forever"), false);
  assert.equal(looksSpam("Error code 0000000000 on export"), false);
});

test("looksSpam still flags whole-word banned terms and plurals", () => {
  assert.equal(looksSpam("best casino bonuses"), true);
  assert.equal(looksSpam("casinos near you"), true);
  assert.equal(looksSpam("free   money now"), true);
  assert.equal(looksSpam("xxx videos"), true);
});

import { isRecord, isValidDocId, isValidVoterId } from "../src/lib/public-api-helpers.ts";

test("isRecord accepts only plain JSON objects as request bodies", () => {
  assert.equal(isRecord({ key: "pk_x" }), true);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord("body"), false);
  assert.equal(isRecord(42), false);
  assert.equal(isRecord(undefined), false);
});

test("isValidVoterId enforces the widget voter id shape", () => {
  assert.equal(isValidVoterId("v_abc12345"), true);
  assert.equal(isValidVoterId("v_i"), false);
  assert.equal(isValidVoterId("has space in it"), false);
  assert.equal(isValidVoterId(12345678), false);
});

test("isValidDocId rejects ids Firestore doc() would throw on", () => {
  assert.equal(isValidDocId("AbC123xYz"), true);
  assert.equal(isValidDocId(""), false);
  assert.equal(isValidDocId("a/b"), false);
  assert.equal(isValidDocId("."), false);
  assert.equal(isValidDocId(".."), false);
  assert.equal(isValidDocId("__reserved__"), false);
  assert.equal(isValidDocId("x".repeat(1501)), false);
  assert.equal(isValidDocId(null), false);
});

import { foldForSearch, similarWords, titleMatchesSimilar } from "../src/lib/public-api-helpers.ts";

test("similarWords keeps three-letter topics and drops stopwords", () => {
  assert.deepEqual(similarWords("bug fix"), ["bug", "fix"]);
  assert.deepEqual(similarWords("please add dark mode"), ["dark", "mode"]);
  assert.deepEqual(similarWords("quiero una cosa para el panel"), ["cosa", "panel"]);
  assert.deepEqual(similarWords("the and for"), []);
  assert.deepEqual(similarWords("dark dark DARK mode"), ["dark", "mode"]);
});

test("similar matching is accent-insensitive both ways", () => {
  assert.equal(foldForSearch("Configuración"), "configuracion");
  assert.equal(titleMatchesSimilar("Configuración avanzada", similarWords("configuracion")), true);
  assert.equal(titleMatchesSimilar("Configuracion avanzada", similarWords("configuración")), true);
  assert.equal(titleMatchesSimilar("Dark mode", similarWords("export csv")), false);
});

test("similar matching needs a word prefix, not any substring", () => {
  // Substring matching surfaced "Capital gains report" for an "api"
  // query and "Rapid export" for "api" too: unrelated dedup prompts.
  assert.equal(titleMatchesSimilar("Capital gains report", similarWords("api access")), false);
  assert.equal(titleMatchesSimilar("Rapid export", similarWords("api")), false);
  // A typed prefix still matches while the user is mid-word.
  assert.equal(titleMatchesSimilar("Dark mode", similarWords("dar")), true);
  assert.equal(titleMatchesSimilar("API access tokens", similarWords("api")), true);
});

import { isValidEmail } from "../src/lib/public-api-helpers.ts";

test("isValidEmail accepts ordinary, plus-addressed and subdomain mail", () => {
  assert.equal(isValidEmail("user@example.com"), true);
  assert.equal(isValidEmail("first.last+tag@mail.example.co.uk"), true);
  assert.equal(isValidEmail("  user@example.com  "), true);
});

test("isValidEmail rejects malformed addresses the old regex accepted", () => {
  assert.equal(isValidEmail("a@b..c"), false);
  assert.equal(isValidEmail("..@x.com"), false);
  assert.equal(isValidEmail("a@b.c"), false);
  assert.equal(isValidEmail("a@-example.com"), false);
  assert.equal(isValidEmail("a@example-.com"), false);
  assert.equal(isValidEmail("a b@example.com"), false);
  assert.equal(isValidEmail("a@@example.com"), false);
  assert.equal(isValidEmail("a@localhost"), false);
  assert.equal(isValidEmail(`${"a".repeat(65)}@example.com`), false);
  // DNS labels cap at 63 chars; a longer label can never resolve.
  assert.equal(isValidEmail(`a@${"b".repeat(64)}.com`), false);
  assert.equal(isValidEmail(`a@${"b".repeat(63)}.com`), true);
  assert.equal(isValidEmail(42), false);
  assert.equal(isValidEmail(""), false);
});

import { parseVoteAction } from "../src/lib/public-api-helpers.ts";

test("parseVoteAction accepts up/down and defaults an omitted action to up", () => {
  assert.equal(parseVoteAction("up"), "up");
  assert.equal(parseVoteAction("down"), "down");
  // Older embeds may omit the field; that stays an upvote.
  assert.equal(parseVoteAction(undefined), "up");
});

test("parseVoteAction rejects a present-but-invalid action instead of upvoting", () => {
  // Previously anything that was not exactly "down" silently became
  // an upvote, so a typo'd "dwon" recorded the opposite of intent.
  assert.equal(parseVoteAction("dwon"), null);
  assert.equal(parseVoteAction("UP"), null);
  assert.equal(parseVoteAction(""), null);
  assert.equal(parseVoteAction(null), null);
  assert.equal(parseVoteAction(1), null);
  assert.equal(parseVoteAction(true), null);
});

import { graphemeLength } from "../src/lib/public-api-helpers.ts";

test("graphemeLength counts visible characters, not UTF-16 units", () => {
  assert.equal(graphemeLength("abc"), 3);
  assert.equal(graphemeLength(""), 0);
  // Two emoji: .length is 4, so the title minimum of 3 used to pass
  // a two-character title.
  assert.equal("\u{1F600}\u{1F600}".length, 4);
  assert.equal(graphemeLength("\u{1F600}\u{1F600}"), 2);
  // Family emoji is one grapheme despite 8 UTF-16 units.
  assert.equal(graphemeLength("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"), 1);
  // Combining accent is part of the previous grapheme.
  assert.equal(graphemeLength("cafe\u0301"), 4);
});

test("similar lookup tokenises non-Latin scripts", () => {
  // [^a-z0-9] split Cyrillic titles into nothing, so similar-idea
  // dedup silently never ran for them.
  const words = similarWords("тёмная тема");
  assert.ok(words.length > 0);
  assert.equal(titleMatchesSimilar("Тёмная тема для доски", words), true);
  assert.equal(titleMatchesSimilar("Светлая тема", similarWords("тёмная")), false);
});

test("cleanStr strips bidi overrides, zero-width and control chars", () => {
  assert.equal(cleanStr("hello\u202egnp.exe", 140), "hellognp.exe");
  assert.equal(cleanStr("a\u0000b\u200bc\ufeffd", 140), "abcd");
  // Newlines and tabs in descriptions survive.
  assert.equal(cleanStr("line one\n\tline two", 140), "line one\n\tline two");
});

test("looksSpam catches schemeless www. link drops", () => {
  assert.equal(looksSpam("visit www.cheap-pills.example now"), true);
  assert.equal(
    looksSpam(
      "Please support the export format documented at www.example.com/docs/spec for our whole team"
    ),
    false
  );
  assert.equal(looksSpam("Add a www. subdomain redirect option please"), false);
});

test("looksSpam catches separator variants of multi-word spam", () => {
  assert.equal(looksSpam("free-money now"), true);
  assert.equal(looksSpam("crypto_giveaway here"), true);
  assert.equal(looksSpam("make-money-fast"), true);
  assert.equal(looksSpam("free money"), true);
  assert.equal(looksSpam("Add a free tier, money back guarantee"), false);
});

test("cleanStr strips invisible and tag characters, keeps ZWNJ/ZWJ", () => {
  assert.equal(cleanStr("hi\u2060\u00ad\u061c\u{e0041}there", 140), "hithere");
  assert.equal(cleanStr("a\u200cb\u200dc", 140), "a\u200cb\u200dc");
});

test("similarWords keeps two-character CJK words, drops generic verbs", () => {
  assert.deepEqual(similarWords("暗色 模式"), ["暗色", "模式"]);
  assert.deepEqual(similarWords("I want dark mode please"), ["dark", "mode"]);
  assert.deepEqual(similarWords("to in on"), []);
});

import { isJsonContentType } from "../src/lib/public-api-helpers.ts";

test("isJsonContentType accepts JSON media types with parameters", () => {
  assert.equal(isJsonContentType("application/json"), true);
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("Application/JSON ; charset=UTF-8"), true);
  assert.equal(isJsonContentType("application/vnd.feedloop+json"), true);
});

test("isJsonContentType rejects simple-request media types", () => {
  // A text/plain body is a CORS simple request (no preflight), so any
  // site could POST votes/suggestions from a visitor's browser/IP if
  // the routes parsed JSON regardless of Content-Type.
  assert.equal(isJsonContentType("text/plain"), false);
  assert.equal(isJsonContentType("application/x-www-form-urlencoded"), false);
  assert.equal(isJsonContentType("multipart/form-data; boundary=x"), false);
  assert.equal(isJsonContentType(""), false);
  assert.equal(isJsonContentType(null), false);
  assert.equal(isJsonContentType(undefined), false);
});

import { contentLengthExceeds, MAX_JSON_BODY_BYTES } from "../src/lib/public-api-helpers.ts";

test("contentLengthExceeds flags declared bodies over the JSON cap", () => {
  assert.equal(contentLengthExceeds(String(MAX_JSON_BODY_BYTES)), false);
  assert.equal(contentLengthExceeds(String(MAX_JSON_BODY_BYTES + 1)), true);
  assert.equal(contentLengthExceeds("999999999"), true);
});

test("contentLengthExceeds ignores a missing or malformed header", () => {
  // Chunked requests carry no Content-Length; those still parse (the
  // field caps apply after), this only rejects honestly-declared
  // oversized bodies before req.json() buffers them whole.
  assert.equal(contentLengthExceeds(null), false);
  assert.equal(contentLengthExceeds(undefined), false);
  assert.equal(contentLengthExceeds(""), false);
  assert.equal(contentLengthExceeds("abc"), false);
  assert.equal(contentLengthExceeds("-5"), false);
  assert.equal(contentLengthExceeds("12.5"), false);
});

import { checkRateLimit } from "../src/lib/public-api-helpers.ts";

test("checkRateLimit reports seconds until the window resets", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  assert.deepEqual(checkRateLimit(buckets, "a", 1, 60_000, t0), {
    allowed: true,
    retryAfterSeconds: 0,
  });
  // Blocked 1.5s into a 60s window: 58.5s remain, rounded up so a
  // client honouring Retry-After does not retry into a still-full
  // window. The 429 responses carried no Retry-After at all.
  assert.deepEqual(checkRateLimit(buckets, "a", 1, 60_000, t0 + 1_500), {
    allowed: false,
    retryAfterSeconds: 59,
  });
  assert.deepEqual(checkRateLimit(buckets, "a", 1, 60_000, t0 + 59_999), {
    allowed: false,
    retryAfterSeconds: 1,
  });
});

import { clientIp } from "../src/lib/public-api-helpers.ts";

test("clientIp skips empty and unknown forwarded-for entries", () => {
  // ", 203.0.113.7" and "unknown, 203.0.113.7" both bucketed every
  // such caller together as "unknown", so one abuser rate-limited
  // everyone behind the same proxy chain.
  assert.equal(clientIp(", 203.0.113.7", null), "203.0.113.7");
  assert.equal(clientIp("unknown, 203.0.113.7", null), "203.0.113.7");
  assert.equal(clientIp(" 203.0.113.7 , 10.0.0.1", null), "203.0.113.7");
});

test("clientIp normalises case, brackets and ports into one bucket", () => {
  assert.equal(clientIp("FE80::1", null), "fe80::1");
  assert.equal(clientIp("[fe80::1]:443", null), "fe80::1");
  assert.equal(clientIp("203.0.113.7:51234", null), "203.0.113.7");
});

test("clientIp prefers x-real-ip and falls back to unknown", () => {
  assert.equal(clientIp("203.0.113.7", "198.51.100.9"), "198.51.100.9");
  assert.equal(clientIp(null, " 198.51.100.9 "), "198.51.100.9");
  assert.equal(clientIp(null, null), "unknown");
  assert.equal(clientIp("", ""), "unknown");
  assert.equal(clientIp("unknown", "unknown"), "unknown");
});

test("rateLimitBucket eviction spares a just-refreshed bucket", () => {
  const buckets: RateBuckets = new Map();
  const t0 = 1_000_000;
  rateLimitBucket(buckets, "old", 5, 1_000, t0);
  for (let i = 0; i < RATE_BUCKET_MAX - 1; i++) {
    rateLimitBucket(buckets, `k${i}`, 5, 1_000, t0 + 900);
  }
  // "old" opens a fresh window; Map.set on an existing key keeps its
  // original insertion slot, so the next new key evicted the bucket
  // that had just been used instead of a stale one.
  rateLimitBucket(buckets, "old", 5, 1_000, t0 + 1_001);
  rateLimitBucket(buckets, "newkey", 5, 1_000, t0 + 1_001);
  assert.equal(buckets.has("old"), true);
  assert.equal(buckets.has("newkey"), true);
  assert.equal(buckets.size, RATE_BUCKET_MAX);
});

import { voteDocId } from "../src/lib/public-api-helpers.ts";

test("voteDocId keeps the existing suggestion_voter shape", () => {
  assert.equal(voteDocId("AbC123", "v_abc12345"), "AbC123_v_abc12345");
});

test("voteDocId rejects ids whose combined length Firestore would throw on", () => {
  // Each part passed its own check (doc id <= 1500 bytes, voter
  // <= 128 chars) but the joined vote doc id could exceed 1500
  // bytes, so collection().doc() threw outside the transaction
  // try/catch and the vote 500ed instead of answering bad_suggestion.
  assert.equal(voteDocId("x".repeat(1500), "v_abc12345"), null);
  assert.equal(voteDocId("é".repeat(800), "v_abc12345"), null);
  assert.equal(voteDocId("x".repeat(1400), "v_abc12345"), "x".repeat(1400) + "_v_abc12345");
});

import { normalizeEmail } from "../src/lib/public-api-helpers.ts";

test("normalizeEmail trims and lowercases for storage", () => {
  // Stored as typed, "User@Example.com" and "user@example.com" were
  // two different voter_email values for the same person.
  assert.equal(normalizeEmail("  User.Name+Tag@Example.COM "), "user.name+tag@example.com");
  assert.equal(normalizeEmail("user@example.com"), "user@example.com");
  assert.equal(normalizeEmail(""), "");
  assert.equal(normalizeEmail(undefined), "");
  assert.equal(normalizeEmail(42), "");
});

test("clientIp rejects non-IP garbage and unifies equivalent forms", () => {
  // A rotating garbage header value minted a fresh rate-limit bucket
  // per request; leading-zero IPv4 and zone-id IPv6 forms of one
  // address split across buckets.
  assert.equal(clientIp("203.0.113.7", "not-an-ip"), "203.0.113.7");
  assert.equal(clientIp("garbage", null), "unknown");
  assert.equal(clientIp("999.1.1.1", null), "unknown");
  assert.equal(clientIp("203.000.113.007", null), "203.0.113.7");
  assert.equal(clientIp("fe80::1%eth0", null), "fe80::1");
  assert.equal(clientIp("::ffff:203.0.113.7", null), "203.0.113.7");
});

test("looksSpam sees through leetspeak banned terms", () => {
  assert.equal(looksSpam("cheap v1agra here"), true);
  assert.equal(looksSpam("best c@sino bonuses"), true);
  assert.equal(looksSpam("free m0ney now"), true);
  // Digits inside ordinary words are not leetspeak spam.
  assert.equal(looksSpam("Add 2fa login and oauth2 support"), false);
  assert.equal(looksSpam("Export to mp3 and h264"), false);
});

test("cleanTitle collapses embedded newlines and tabs to one line", () => {
  // cleanStr keeps \n/\t for descriptions; a title carrying them
  // rendered as a multi-line card and broke similar-title matching.
  assert.equal(cleanTitle("dark\nmode\t please", 140), "dark mode please");
  assert.equal(cleanTitle("  spaced   out  ", 140), "spaced out");
  assert.equal(cleanTitle(undefined, 140), "");
});

test("clientIp validates and canonicalises IPv6 forms", () => {
  // Any string of hex digits and colons used to bucket, so rotating
  // ":::", "1:2:3:4:5:6:7:8:9" etc. minted fresh buckets; equivalent
  // spellings of one address split across buckets.
  assert.equal(clientIp(":::", null), "unknown");
  assert.equal(clientIp("1:2:3:4:5:6:7:8:9", null), "unknown");
  assert.equal(clientIp("12345::1", null), "unknown");
  assert.equal(clientIp("fe80::1::2", null), "unknown");
  assert.equal(clientIp("[fe80::1]garbage", null), "unknown");
  assert.equal(clientIp("0:0:0:0:0:0:0:1", null), "::1");
  assert.equal(clientIp("fe80:0001:0000:0000:0000:0000:0000:0001", null), "fe80:1::1");
  assert.equal(clientIp("FE80:1::1", null), "fe80:1::1");
  assert.equal(clientIp("0:0:0:0:0:ffff:203.0.113.7", null), "203.0.113.7");
  assert.equal(clientIp("::ffff:cb00:7107", null), "203.0.113.7");
  assert.equal(clientIp("2001:db8:0:1:1:1:1:1", null), "2001:db8:0:1:1:1:1:1");
});

import { readJsonBody } from "../src/lib/public-api-helpers.ts";

test("readJsonBody caps the actual bytes, not just the declared length", async () => {
  // contentLengthExceeds only sees the header: a chunked body (no
  // Content-Length) was buffered whole by req.json() however large.
  async function* chunks(parts: string[]) {
    for (const p of parts) yield new TextEncoder().encode(p);
  }
  assert.deepEqual(await readJsonBody(chunks(['{"a":', "1}"]), 64), {
    ok: true,
    value: { a: 1 },
  });
  assert.deepEqual(await readJsonBody(chunks(['{"a":"', "x".repeat(100), '"}']), 64), {
    ok: false,
    error: "body_too_large",
  });
  assert.deepEqual(await readJsonBody(chunks(["not json"]), 64), {
    ok: false,
    error: "bad_json",
  });
  assert.deepEqual(await readJsonBody(null, 64), { ok: false, error: "bad_json" });
  // A multi-byte character split across chunks must survive decoding.
  const bytes = new TextEncoder().encode('{"t":"caf\u00e9 \u{1f600}"}');
  async function* split() {
    yield bytes.slice(0, 9);
    yield bytes.slice(9);
  }
  assert.deepEqual(await readJsonBody(split(), 64), {
    ok: true,
    value: { t: "caf\u00e9 \u{1f600}" },
  });
});

import { PUBLIC_API_CORS_HEADERS } from "../src/lib/public-api-helpers.ts";

test("public API CORS headers allow the cross-origin loader fetch", () => {
  // The loader runs on the customer's origin and fetches config from
  // the FeedLoop origin; without Access-Control-Allow-Origin the
  // browser blocks reading the response and config never applies.
  assert.equal(PUBLIC_API_CORS_HEADERS["Access-Control-Allow-Origin"], "*");
  assert.match(PUBLIC_API_CORS_HEADERS["Access-Control-Allow-Methods"], /GET/);
  assert.match(PUBLIC_API_CORS_HEADERS["Access-Control-Allow-Methods"], /POST/);
  assert.match(PUBLIC_API_CORS_HEADERS["Access-Control-Allow-Headers"], /Content-Type/i);
});

test("looksSpam sees through homoglyph and dot-separated banned terms", () => {
  // Cyrillic/Greek lookalikes and dot separators are the same spam:
  // "vi\u0430gra" (Cyrillic a), "c\u0430sin\u03bf" (Greek omicron).
  assert.equal(looksSpam("cheap vi\u0430gra here"), true);
  assert.equal(looksSpam("best c\u0430sin\u03bf bonuses"), true);
  assert.equal(looksSpam("free.money now"), true);
  assert.equal(looksSpam("crypto.giveaway inside"), true);
  assert.equal(looksSpam("v.i.a.g.r.a cheap"), true);
  // Ordinary dotted words and non-Latin text stay clean.
  assert.equal(looksSpam("Add node.js support"), false);
  assert.equal(looksSpam("\u0421\u0434\u0435\u043b\u0430\u0439 \u0442\u0451\u043c\u043d\u0443\u044e \u0442\u0435\u043c\u0443"), false);
});

test("cleanStr strips unpaired surrogates from visitor input", () => {
  // JSON can carry "\ud800" escapes; stored lone surrogates break
  // UTF-8 encoding downstream (Firestore writes, JSON responses).
  assert.equal(cleanStr("hi \ud800 there", 100), "hi  there");
  assert.equal(cleanStr("hi \udc00 there", 100), "hi  there");
  assert.equal(cleanStr("\ud800\ud800x", 100), "x");
  // Valid pairs (emoji) survive untouched.
  assert.equal(cleanStr("hi \u{1f600} there", 100), "hi \u{1f600} there");
});

test("foldForSearch unifies Greek final and medial sigma", () => {
  // toLowerCase maps word-final Σ to ς but medial Σ to σ, so a title
  // in caps ("ΟΔΟΣ") folded differently from the same word typed in
  // lowercase with a medial sigma and search missed it.
  assert.equal(foldForSearch("ΟΔΟΣ"), foldForSearch("οδοσ"));
  assert.equal(foldForSearch("ΣΣ"), "σσ");
});

test("isValidEmail accepts punycode TLDs", () => {
  // Internationalised domains are stored/sent in punycode form; the
  // alphabetic-TLD check rejected every xn-- TLD (e.g. .рф).
  assert.equal(isValidEmail("a@example.xn--p1ai"), true);
  assert.equal(isValidEmail("a@xn--e1afmkfd.xn--p1ai"), true);
  assert.equal(isValidEmail("a@example.xn--"), false);
  assert.equal(isValidEmail("a@example.c0m"), false);
});

test("looksSpam sees separator-spelled banned terms", () => {
  // Dotted single letters were normalised, but the same trick with
  // underscores, hyphens or spaces sailed past.
  assert.equal(looksSpam("v_i_a_g_r_a cheap"), true);
  assert.equal(looksSpam("v i a g r a cheap"), true);
  assert.equal(looksSpam("c-a-s-i-n-o bonus"), true);
  // Ordinary spaced/hyphenated text stays clean.
  assert.equal(looksSpam("Add a b testing for the board"), false);
  assert.equal(looksSpam("support e-mail notifications"), false);
});

test("normalizeEmail punycodes internationalised domains", () => {
  // A voter typing a@münchen.de was rejected as bad_email: the
  // domain-label check is ASCII-only. Normalising to the punycode
  // form (what DNS/mail actually use) makes it valid and canonical,
  // so the unicode and punycode spellings are one recipient.
  assert.equal(normalizeEmail("User@München.de"), "user@xn--mnchen-3ya.de");
  assert.equal(isValidEmail(normalizeEmail("a@münchen.de")), true);
  assert.equal(normalizeEmail("User@Example.COM"), "user@example.com");
  assert.equal(normalizeEmail("not-an-email"), "not-an-email");
  assert.equal(normalizeEmail(42), "");
});

test("normalizeEmail does not strip a port or path into a valid address", () => {
  // URL hostname parsing silently dropped ":25" / "/path", turning
  // an invalid address into a different, valid one that the route
  // then stored as the close-the-loop recipient.
  assert.equal(isValidEmail(normalizeEmail("a@example.com:25")), false);
  assert.equal(isValidEmail(normalizeEmail("a@example.com/path")), false);
  assert.equal(isValidEmail(normalizeEmail("a@example.com?x=1")), false);
  // A trailing root dot is the same domain, not a different address.
  assert.equal(normalizeEmail("User@Example.com."), "user@example.com");
  assert.equal(isValidEmail(normalizeEmail("a@example.com.")), true);
});

test("voteDocId rejects joins that land on Firestore's reserved pattern", () => {
  // Each part passed its own validation ("__abc" is a legal doc id,
  // "xyz__" a legal voter id), but the join "__abc_xyz__" matches
  // the reserved __.*__ pattern and doc() threw outside the vote
  // route's transaction try/catch.
  assert.equal(voteDocId("__abc", "xyz__"), null);
  assert.equal(voteDocId("__abc", "v_xyz"), "__abc_v_xyz");
});

test("clientIp buckets IPv4-mapped IPv6 with the plain IPv4 form", () => {
  // The same caller arriving as ::ffff:1.2.3.4 and as 1.2.3.4 got
  // two rate-limit buckets, doubling every limit.
  assert.equal(clientIp("::ffff:1.2.3.4", null), "1.2.3.4");
  assert.equal(clientIp("::ffff:0102:0304", null), "1.2.3.4");
  assert.equal(clientIp("[::ffff:1.2.3.4]:443", null), "1.2.3.4");
});

test("cleanTitle strips blank filler characters that fake a title", () => {
  // Hangul/braille blank fillers render as nothing but counted as
  // graphemes, so three of them passed the 3-character title
  // minimum and posted a blank card; a project name of fillers
  // likewise read back nameless.
  assert.equal(cleanTitle("\u3164\u3164\u3164", 140), "");
  assert.equal(cleanTitle("\u2800\u2800Dark\u2800mode", 140), "Dark mode");
  assert.equal(cleanTitle("\uffa0\uffa0\uffa0", 140), "");
  // Combining grapheme joiner is invisible everywhere, not just titles.
  assert.equal(cleanStr("a\u034fb", 140), "ab");
});

test("similarWords drops generic question words, not just request verbs", () => {
  // "can we get dark mode" searched can+get+dark+mode and
  // "how does export work" searched how+does+export+work: the
  // generic words match half the board and crowd the five slots.
  assert.deepEqual(similarWords("can we get dark mode please"), ["dark", "mode"]);
  assert.deepEqual(similarWords("how does export work"), ["export", "work"]);
  assert.deepEqual(similarWords("como puedo exportar datos"), ["exportar", "datos"]);
});

import { normalizePublicKey } from "../src/lib/public-api-helpers.ts";

test("normalizePublicKey trims and lowercases a copied project key", () => {
  // Keys are generated lowercase hex (pk_ + 24 chars), but a key
  // copied with surrounding space or uppercased by a CSS
  // text-transform on the customer's page failed the strict regex
  // and every public route answered unknown_project.
  assert.equal(normalizePublicKey("pk_0123456789abcdef01234567"), "pk_0123456789abcdef01234567");
  assert.equal(normalizePublicKey("  pk_0123456789abcdef01234567  "), "pk_0123456789abcdef01234567");
  assert.equal(normalizePublicKey("PK_0123456789ABCDEF01234567"), "pk_0123456789abcdef01234567");
  assert.equal(normalizePublicKey("pk_short"), null);
  assert.equal(normalizePublicKey("pk_0123456789abcdef0123456g"), null);
  assert.equal(normalizePublicKey(42), null);
  assert.equal(normalizePublicKey(null), null);
});

test("titleMatchesSimilar matches a compound query word against spaced title words", () => {
  // Typing "darkmode" produced the single keyword "darkmode",
  // which is a prefix of neither "dark" nor "mode", so the dedup
  // prompt never fired for the existing "Dark mode" idea. The
  // reverse (spaced query, compound title) already matched.
  assert.equal(titleMatchesSimilar("Dark mode", similarWords("darkmode")), true);
  assert.equal(titleMatchesSimilar("Dark mode please", similarWords("darkmode")), true);
  // Exact whole-token join only: "model" must not match "mode later"
  // by spanning the token boundary mid-word.
  assert.equal(titleMatchesSimilar("Mode later", similarWords("model")), false);
  assert.equal(titleMatchesSimilar("Capital gains", similarWords("api")), false);
});

test("similar matching handles inflected query words against base titles", () => {
  // Prefix matching is one-directional: "export" matches a title
  // "Exporting…", but typing the inflected form "exporting" never
  // matched the existing "Export to CSV", so the dedup prompt
  // stayed silent for the most natural phrasing.
  assert.equal(titleMatchesSimilar("Export to CSV", similarWords("exporting data")), true);
  assert.equal(titleMatchesSimilar("Export to CSV", similarWords("exports")), true);
  assert.equal(titleMatchesSimilar("Dark mode", similarWords("themes")), false);
  // Not a stemmer free-for-all: "model" must still not match "mode"
  // (the compound-join rule already guards that boundary).
  assert.equal(titleMatchesSimilar("Mode later", similarWords("model")), false);
});

test("looksSpam sees through emoji-separated banned terms", () => {
  // Zero-width, leetspeak, homoglyph and dotted-letter evasions are
  // normalised, but an emoji between letters was not: "via💊gra"
  // posted straight to the board.
  assert.equal(looksSpam("cheap via💊gra here"), true);
  assert.equal(looksSpam("v💊i💊a💊g💊r💊a deals"), true);
  assert.equal(looksSpam("free 🎁 money now"), true);
  // Ordinary emoji in a real suggestion stay fine.
  assert.equal(looksSpam("Add 💊 medication reminders please"), false);
  assert.equal(looksSpam("Dark mode 🌙 for the dashboard"), false);
});

test("cleanTitle rejects titles with no visible letter, digit or symbol", () => {
  // Blank fillers are stripped, but combining marks / variation
  // selectors separated by spaces survived and counted as
  // graphemes: "◌́ ◌́ ◌́" passed the 3-character title minimum and
  // posted a blank card. Punctuation-only titles are the same card.
  assert.equal(cleanTitle("\u0301 \u0301 \u0301", 140), "");
  assert.equal(cleanTitle("\ufe0f \ufe0f \ufe0f", 140), "");
  assert.equal(cleanTitle("!!! ???", 140), "");
  // Real titles keep their marks, keycaps and emoji.
  assert.equal(cleanTitle("Café ☕", 140), "Café ☕");
  assert.equal(cleanTitle("1️⃣ first idea", 140), "1️⃣ first idea");
  assert.equal(cleanTitle("🎉🎉🎉", 140), "🎉🎉🎉");
});

test("cleanTitle collapses spaces left around invisible characters", () => {
  // Whitespace collapsed before cleanStr stripped zero-width/bidi
  // characters, so "dark <ZWSP> mode" kept a double space on the
  // card (cleanWidgetName already collapsed after stripping).
  assert.equal(cleanTitle("dark \u200b mode please", 140), "dark mode please");
  assert.equal(cleanTitle("dark \u202e mode", 140), "dark mode");
  assert.equal(cleanTitle("\u200b dark mode", 140), "dark mode");
});

test("looksSpam sees through slash/plus/pipe-joined banned phrases", () => {
  // Hyphen/underscore/dot joins were handled; "free/money" and
  // "crypto/giveaway" are the same phrases with a different joiner.
  assert.equal(looksSpam("free/money now"), true);
  assert.equal(looksSpam("crypto/giveaway"), true);
  assert.equal(looksSpam("free+money"), true);
  assert.equal(looksSpam("make|money|fast"), true);
  // A slash in a real suggestion is not spam by itself.
  assert.equal(looksSpam("Add CSV/JSON export please"), false);
});

import { isHoneypotTripped } from "../src/lib/public-api-helpers.ts";

test("isHoneypotTripped ignores whitespace-only autofill", () => {
  // Browser autofill can drop a space into the hidden field; the
  // truthiness check then answered fake success and silently
  // discarded a real suggestion.
  assert.equal(isHoneypotTripped(""), false);
  assert.equal(isHoneypotTripped("   "), false);
  assert.equal(isHoneypotTripped(undefined), false);
  assert.equal(isHoneypotTripped(null), false);
  assert.equal(isHoneypotTripped("https://spam.example"), true);
  assert.equal(isHoneypotTripped(" x "), true);
  assert.equal(isHoneypotTripped(123), true);
});

test("clientIp buckets a trailing-dot IPv4 with the plain form", () => {
  // The FQDN root-dot spelling ("1.2.3.4.", as URL/hostname parsers
  // emit it) fell into the shared "unknown" bucket, so one such
  // caller rate-limited every other unidentifiable caller.
  assert.equal(clientIp("1.2.3.4.", null), "1.2.3.4");
  assert.equal(clientIp("1.2.3.4.:51234", null), "1.2.3.4");
  assert.equal(clientIp("::ffff:1.2.3.4.", null), "1.2.3.4");
  // A double dot is not a root dot; it stays garbage.
  assert.equal(clientIp("1.2.3.4..", null), "unknown");
});

test("similarWords drops contraction fragments, not just stopwords", () => {
  // "don't" tokenised to "don" + "t": the fragment is no stopword,
  // so it took a keyword slot and matched titles starting "Don…".
  // Same for doesn't/won't and the apostrophe-less spellings.
  assert.deepEqual(similarWords("I don't like dark mode"), ["dark", "mode"]);
  assert.deepEqual(similarWords("it doesn’t sync data"), ["sync", "data"]);
  assert.deepEqual(similarWords("wont load dashboard charts"), ["load", "dashboard", "charts"]);
  assert.deepEqual(similarWords("cannot export csv"), ["export", "csv"]);
});

test("normalizePublicKey strips surrounding quotes from a copied key", () => {
  // A key copied out of a .env file, JSON config or docs snippet
  // arrives quoted ('"pk_..."'); every public route then answered
  // unknown_project for a real project.
  const key = "pk_0123456789abcdef01234567";
  assert.equal(normalizePublicKey(`"${key}"`), key);
  assert.equal(normalizePublicKey(`'${key}'`), key);
  assert.equal(normalizePublicKey(`  "${key}"  `), key);
  assert.equal(normalizePublicKey(`“${key}”`), key);
  // Mismatched or doubled quotes are not a copied key.
  assert.equal(normalizePublicKey(`"${key}'`), null);
  assert.equal(normalizePublicKey(`""${key}""`), null);
});

test("similar matching handles Spanish verb inflections against infinitives", () => {
  // English suffixes were handled, Spanish were not: typing
  // "exportando datos" never matched the existing "Exportar a CSV"
  // (neither is a prefix of the other past "exporta"), so the dedup
  // prompt stayed silent for the natural Spanish phrasing.
  assert.equal(titleMatchesSimilar("Exportar a CSV", similarWords("exportando datos")), true);
  assert.equal(titleMatchesSimilar("Exportando datos", similarWords("exportar")), true);
  assert.equal(titleMatchesSimilar("Sincronizar cuentas", similarWords("sincronizado")), true);
  assert.equal(titleMatchesSimilar("Exportar a CSV", similarWords("importando datos")), false);
  assert.equal(titleMatchesSimilar("Cantar en grupo", similarWords("contando votos")), false);
  // Short stems are not verb proof: "solar" must not match "solado".
  assert.equal(titleMatchesSimilar("Panel solar", similarWords("solado")), false);
});

test("similarWords drops let/you request framing, not just question words", () => {
  // "let's add dark mode" tokenised to let+s and "let" took a
  // keyword slot (matching "Let…" titles); pronoun "you" did the
  // same in "you should add…"-style phrasing. Both are framing,
  // like want/can, never the topic.
  assert.deepEqual(similarWords("let's add dark mode"), ["dark", "mode"]);
  assert.deepEqual(similarWords("lets export csv"), ["export", "csv"]);
  assert.deepEqual(similarWords("you can export csv"), ["export", "csv"]);
});

test("similar matching handles Spanish present tense against infinitives", () => {
  // Gerund/participle matched, present tense did not: "no exportan
  // los datos" never matched "Exportar a CSV", nor "aprende" the
  // existing "Aprender…" idea. Both directions, -ar/-er/-ir.
  assert.equal(titleMatchesSimilar("Exportar a CSV", similarWords("no exportan datos")), true);
  assert.equal(titleMatchesSimilar("No exportan los datos", similarWords("exportar")), true);
  assert.equal(titleMatchesSimilar("Exportar a CSV", similarWords("exporta datos")), true);
  assert.equal(titleMatchesSimilar("Aprender idiomas", similarWords("aprenden rapido")), true);
  assert.equal(titleMatchesSimilar("Escribir notas", similarWords("escriben notas")), true);
  assert.equal(titleMatchesSimilar("Sincronizar cuentas", similarWords("sincronizamos cuentas")), true);
  // Different verbs and stem-changing lookalikes stay apart.
  assert.equal(titleMatchesSimilar("Importar a CSV", similarWords("exportan datos")), false);
  assert.equal(titleMatchesSimilar("Contar votos", similarWords("cuenta")), false);
  assert.equal(titleMatchesSimilar("Panel solar", similarWords("solado")), false);
  assert.equal(titleMatchesSimilar("Casa grande", similarWords("casar")), false);
});

test("similar matching handles short-stem Spanish -er/-ir verbs", () => {
  // The 4+ stem guard excluded whole common verbs: "comiendo"
  // (stem com) never matched "Comer…", nor "viviendo" "Vivir…".
  // -iendo/-ido and the -er/-ir infinitive are unambiguously
  // verbal, unlike -ar/-ado ("solar"/"solado" below).
  assert.equal(titleMatchesSimilar("Comer sano", similarWords("comiendo sano")), true);
  assert.equal(titleMatchesSimilar("Comiendo sano", similarWords("comer")), true);
  assert.equal(titleMatchesSimilar("Vivir mejor", similarWords("viviendo mejor")), true);
  assert.equal(titleMatchesSimilar("Comer sano", similarWords("comen")), true);
  assert.equal(titleMatchesSimilar("Subir archivos", similarWords("subido")), true);
  // The -ar/-ado guard stays: short stems there are nouns/adjectives.
  assert.equal(titleMatchesSimilar("Panel solar", similarWords("solado")), false);
  assert.equal(titleMatchesSimilar("Salir temprano", similarWords("salado")), false);
  assert.equal(titleMatchesSimilar("Comer sano", similarWords("bebiendo")), false);
});

test("readJsonBody rejects invalid UTF-8 instead of storing replacement characters", async () => {
  // TextDecoder's default replaces undecodable bytes with U+FFFD,
  // so a body with a raw 0xFF inside a title parsed "fine" and the
  // corrupted text was stored. A truncated multi-byte sequence at
  // the end must be bad_json too, not an uncaught throw.
  async function* raw(parts: Uint8Array[]) {
    for (const p of parts) yield p;
  }
  const enc = new TextEncoder();
  assert.deepEqual(
    await readJsonBody(raw([new Uint8Array([123, 34, 97, 34, 58, 34, 255, 34, 125])])),
    { ok: false, error: "bad_json" }
  );
  const truncated = enc.encode('{"a":"é"}').slice(0, 7); // cuts the é in half
  assert.deepEqual(await readJsonBody(raw([truncated])), {
    ok: false,
    error: "bad_json",
  });
  // Valid UTF-8, including a split multi-byte character, still parses.
  const bytes = enc.encode('{"a":"café"}');
  assert.deepEqual(await readJsonBody(raw([bytes.slice(0, 8), bytes.slice(8)])), {
    ok: true,
    value: { a: "café" },
  });
});

test("titleMatchesSimilar matches silent-e and y inflections against base titles", () => {
  // Prefix/suffix matching handled "exporting" -> "Export", but
  // English drops a silent e before -ing ("hoping" vs "Hope") and
  // turns y into i before -es/-ed ("categories" vs "Category"),
  // so the dedup prompt never fired for those typed forms.
  assert.equal(titleMatchesSimilar("Hope for dark mode", similarWords("hoping")), true);
  assert.equal(titleMatchesSimilar("Close the loop emails", similarWords("closing")), true);
  assert.equal(titleMatchesSimilar("Delete old boards", similarWords("deleting")), true);
  assert.equal(titleMatchesSimilar("Create projects faster", similarWords("creating")), true);
  assert.equal(titleMatchesSimilar("Category filters", similarWords("categories")), true);
  assert.equal(titleMatchesSimilar("Query history", similarWords("queries")), true);
  assert.equal(titleMatchesSimilar("Apply filters", similarWords("applied")), true);
  assert.equal(titleMatchesSimilar("Dark theme", similarWords("darkest")), true);
  // Guards: unrelated stems sharing a shape stay unmatched.
  assert.equal(titleMatchesSimilar("Mode selector", similarWords("model")), false);
  assert.equal(titleMatchesSimilar("Hope for dark mode", similarWords("hopping")), false);
  assert.equal(titleMatchesSimilar("Category filters", similarWords("cateries")), false);
});

test("similarWords keeps two-letter tech terms and matches them exactly", () => {
  // "AI summaries" searched only "summaries": the ASCII >=3 filter
  // dropped "ai"/"ui"/"ml", whole topics on a software board, so
  // the dedup prompt missed the existing "AI chat" idea.
  assert.deepEqual(similarWords("AI summaries"), ["ai", "summaries"]);
  assert.deepEqual(similarWords("UI polish"), ["ui", "polish"]);
  assert.equal(titleMatchesSimilar("AI chat", similarWords("AI summaries")), true);
  assert.equal(titleMatchesSimilar("UI polish", similarWords("ui")), true);
  // Exact token only for short words: prefix matching would let
  // "ai" match "aid" and "ui" match "build" titles.
  assert.equal(titleMatchesSimilar("Aid for onboarding", similarWords("ai")), false);
  assert.equal(titleMatchesSimilar("Build pipeline", similarWords("ui")), false);
  // Ordinary two-letter function words stay out.
  assert.deepEqual(similarWords("go to dark mode"), ["dark", "mode"]);
});

test("looksSpam flags banned phrases joined without a separator", () => {
  // Separators between banned-phrase words were interchangeable,
  // but deleting the separator entirely ("freemoney",
  // "makemoneyfast", "cryptogiveaway") evaded every join pattern.
  assert.equal(looksSpam("freemoney now"), true);
  assert.equal(looksSpam("makemoneyfast today"), true);
  assert.equal(looksSpam("cryptogiveaway event"), true);
  // Real words merely containing the joined letters stay clean:
  // the joined form must still be a whole word.
  assert.equal(looksSpam("Add a freemoneyback guarantee badge"), false);
  assert.equal(looksSpam("Dark mode please"), false);
});

test("looksSpam flags banned terms with stretched letters", () => {
  // Stretching a letter ("viiagra", "casinooo", "freee money")
  // is the same banned term; whole-word matching required the
  // exact spelling, so one extra letter evaded the filter.
  assert.equal(looksSpam("viiagra deals"), true);
  assert.equal(looksSpam("casinooo night"), true);
  assert.equal(looksSpam("freee money"), true);
  assert.equal(looksSpam("pornnn clips"), true);
  // The xxx term still needs at least three x's, and real words
  // containing a banned substring stay clean.
  assert.equal(looksSpam("X integration"), false);
  assert.equal(looksSpam("Add XXXL size option please"), false);
  assert.equal(looksSpam("Casino Royale theme night"), true);
});

test("cleanStr treats blank fillers as spaces in bodies too", () => {
  // Titles already did this via cleanTitle, but a description,
  // note or changelog body of only blank fillers stayed truthy
  // and rendered as an empty paragraph everywhere.
  assert.equal(cleanStr("\u3164\u3164", 2000), "");
  assert.equal(cleanStr("Hello\u3164world", 2000), "Hello world");
});

test("normalizeEmail strips repeated trailing dots from the domain", () => {
  // One trailing root dot was stripped, so "a@example.com.." kept
  // a dot, failed validation, and the voter was told their real
  // address was invalid over a copy-paste artefact.
  assert.equal(normalizeEmail("a@EXAMPLE.COM.."), "a@example.com");
  assert.equal(isValidEmail(normalizeEmail("a@example.com...")), true);
  // An empty label inside the domain is still invalid.
  assert.equal(isValidEmail(normalizeEmail("a@example..com")), false);
});

test("checkRateLimit never asks clients to wait longer than one window", () => {
  // A backwards clock jump (NTP correction, VM resume) left the
  // bucket reset far in the future, so Retry-After told clients
  // to wait an hour for a one-minute window.
  const buckets = new Map();
  const t0 = 1_700_000_000_000;
  assert.equal(checkRateLimit(buckets, "k", 1, 60_000, t0).allowed, true);
  const blocked = checkRateLimit(buckets, "k", 1, 60_000, t0 - 3_600_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 60);
});

test("normalizePublicKey repairs a key wrapped across lines when copied", () => {
  // Keys are hex and underscore only, so whitespace inside one is
  // always a copy artefact (snippet wrapped in a doc or chat);
  // it failed the shape check and the board answered
  // unknown_project for a real project.
  const key = "pk_0123456789abcdef01234567";
  assert.equal(normalizePublicKey("pk_01234567\n89abcdef01234567"), key);
  assert.equal(normalizePublicKey("pk_01234567 89abcdef 01234567"), key);
});

test("capGraphemes caps form input by visible characters, preserving typing", () => {
  // HTML maxLength counts UTF-16 units, so a 140-grapheme title
  // limit in the form stopped an emoji title at 70 emoji while
  // the server accepts 140. The cap must preserve everything
  // else exactly (trailing space and newlines while typing).
  assert.equal(capGraphemes("🚀".repeat(150), 140), "🚀".repeat(140));
  assert.equal(capGraphemes("dark mode ", 140), "dark mode ");
  assert.equal(capGraphemes("a\nb\nc", 3), "a\nb");
  assert.equal(capGraphemes("abc", 0), "");
});
import { capGraphemes } from "../src/lib/public-api-helpers.ts";

test("parseOptionalEmail rejects a present-but-non-string email", () => {
  // normalizeEmail(123) returned "", so the suggestion was
  // accepted with the email silently dropped and the voter
  // believed they would be notified when it shipped.
  assert.deepEqual(parseOptionalEmail(undefined), { ok: true, email: "" });
  assert.deepEqual(parseOptionalEmail(null), { ok: true, email: "" });
  assert.deepEqual(parseOptionalEmail("  "), { ok: true, email: "" });
  assert.deepEqual(parseOptionalEmail(" User@Example.com "), {
    ok: true,
    email: "user@example.com",
  });
  assert.deepEqual(parseOptionalEmail(123), { ok: false, email: "" });
  assert.deepEqual(parseOptionalEmail({ address: "a@b.com" }), {
    ok: false,
    email: "",
  });
  assert.deepEqual(parseOptionalEmail("not-an-email"), { ok: false, email: "" });
});
import { parseOptionalEmail } from "../src/lib/public-api-helpers.ts";

test("cleanId trims padded ids from request bodies", () => {
  // The vote route used suggestion_id/voter_id raw: a padded id
  // passed isValidDocId (spaces are legal in a doc id) and then
  // missed its document, answering unknown_suggestion for a real
  // idea. Every other id path trims.
  assert.equal(cleanId(" abc "), "abc");
  assert.equal(cleanId("abc"), "abc");
  assert.equal(cleanId(42), "");
  assert.equal(cleanId(undefined), "");
});
import { cleanId } from "../src/lib/public-api-helpers.ts";
