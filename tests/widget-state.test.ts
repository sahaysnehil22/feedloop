import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidVoterId, makeVoterId } from "../src/lib/voter.ts";
import { countUnread, parseSeenAt, parseVoted } from "../src/lib/widget-state.ts";

test("makeVoterId always satisfies the server voter regex", () => {
  assert.equal(isValidVoterId(makeVoterId()), true);
  const fixed = makeVoterId((bytes) => bytes.fill(0xab));
  assert.equal(fixed, "v_" + "ab".repeat(12));
  const fallback = makeVoterId(() => {
    throw new Error("no crypto");
  });
  assert.equal(isValidVoterId(fallback), true);
  assert.equal(fallback.length, 26);
});

test("parseVoted survives corrupted localStorage values", () => {
  assert.deepEqual(parseVoted(null), {});
  assert.deepEqual(parseVoted("null"), {});
  assert.deepEqual(parseVoted("[1,2]"), {});
  assert.deepEqual(parseVoted("not json"), {});
  assert.deepEqual(parseVoted('{"a":true,"b":false,"c":"yes"}'), { a: true });
});

test("parseSeenAt rejects NaN, negative and future timestamps", () => {
  assert.equal(parseSeenAt(null, 1000), 0);
  assert.equal(parseSeenAt("abc", 1000), 0);
  assert.equal(parseSeenAt("-5", 1000), 0);
  assert.equal(parseSeenAt("500", 1000), 500);
  assert.equal(parseSeenAt("999999", 1000), 1000);
});

test("countUnread ignores entries with invalid dates", () => {
  const entries = ["2026-12-01T00:00:00.000Z", "", "garbage"];
  assert.equal(countUnread(entries, 0), 1);
  assert.equal(countUnread(entries, Date.parse("2026-12-02T00:00:00.000Z")), 0);
});

import { applyVoteDelta, confirmedVoteCount } from "../src/lib/widget-state.ts";

test("applyVoteDelta clamps at zero", () => {
  assert.equal(applyVoteDelta(0, -1), 0);
  assert.equal(applyVoteDelta(3, 1), 4);
  assert.equal(applyVoteDelta(3, -1), 2);
});

test("confirmedVoteCount rejects API error payloads", () => {
  assert.equal(confirmedVoteCount({ ok: true, votes: 5, voted: true }), 5);
  assert.equal(confirmedVoteCount({ error: "rate_limited" }), null);
  assert.equal(confirmedVoteCount({ error: "bad_voter" }), null);
  assert.equal(confirmedVoteCount(null), null);
  assert.equal(confirmedVoteCount({ votes: "5" }), null);
  assert.equal(confirmedVoteCount({ votes: NaN }), null);
});

import { sectionJson } from "../src/lib/widget-state.ts";

test("sectionJson degrades a failed section to null instead of throwing", async () => {
  const ok = (body: unknown) => Promise.resolve({ ok: true, json: async () => body });
  assert.deepEqual(await sectionJson(ok({ suggestions: [1] })), { suggestions: [1] });
  // Non-JSON 500 (proxy error page): r.json() rejects. In load() this
  // used to reject the whole Promise.all and mark the widget broken
  // even when config had loaded fine.
  const html500 = Promise.resolve({
    ok: false,
    json: async () => { throw new SyntaxError("Unexpected token <"); },
  });
  assert.equal(await sectionJson(html500), null);
  // JSON error body on a non-2xx is not section data either.
  const json500 = Promise.resolve({ ok: false, json: async () => ({ error: "db_error" }) });
  assert.equal(await sectionJson(json500), null);
  // Network failure for one section.
  assert.equal(await sectionJson(Promise.reject(new Error("offline"))), null);
  // 2xx but non-JSON / non-object body.
  const badBody = Promise.resolve({
    ok: true,
    json: async () => { throw new SyntaxError("not json"); },
  });
  assert.equal(await sectionJson(badBody), null);
  assert.equal(await sectionJson(ok([1, 2])), null);
  assert.equal(await sectionJson(ok(null)), null);
});

import { matchesSearch } from "../src/lib/widget-state.ts";

test("matchesSearch is accent-insensitive like the similar lookup", () => {
  // Board search used plain toLowerCase().includes(), so a Spanish
  // user typing "configuracion" found nothing titled "Configuración".
  const row = { title: "Configuración avanzada", description: "Panel de ajustes" };
  assert.equal(matchesSearch(row, "configuracion"), true);
  assert.equal(matchesSearch(row, "CONFIGURACIÓN"), true);
  assert.equal(matchesSearch(row, "ajustes"), true);
  assert.equal(matchesSearch(row, "export"), false);
  assert.equal(matchesSearch(row, "   "), true);
  assert.equal(matchesSearch({ title: "Dark mode" }, "dark"), true);
});

import { formatEntryDate, parseSimilar } from "../src/lib/widget-state.ts";

test("parseSimilar drops malformed rows instead of crashing the form", () => {
  // The similar fetch trusted r.similar rows: a row without a title
  // threw on x.title.toLowerCase() and left stale suggestions shown.
  const payload = {
    similar: [
      { id: "a", title: "Dark mode", votes: 3 },
      { id: "b", votes: 1 },
      { title: "No id", votes: 2 },
      { id: "c", title: "Dark mode toggle", votes: "many" },
      "junk",
      null,
    ],
  };
  assert.deepEqual(parseSimilar(payload, "Dark Mode"), [
    { id: "c", title: "Dark mode toggle", votes: 0 },
  ]);
  assert.deepEqual(parseSimilar({ error: "rate_limited" }, "x"), []);
  assert.deepEqual(parseSimilar(null, "x"), []);
  assert.deepEqual(parseSimilar({ similar: "nope" }, "x"), []);
});

test("formatEntryDate never renders Invalid Date", () => {
  assert.equal(formatEntryDate("", "en"), "");
  assert.equal(formatEntryDate("garbage", "es"), "");
  assert.match(formatEntryDate("2026-12-20T00:00:00.000Z", "en"), /2026/);
});

test("matchesSearch folds letters that NFD does not decompose", () => {
  // ß/æ/ø have no canonical decomposition, so mark-stripping alone
  // left "strasse" unable to match "Straße".
  assert.equal(matchesSearch({ title: "Straße export" }, "strasse"), true);
  assert.equal(matchesSearch({ title: "Æsop mode" }, "aesop"), true);
  assert.equal(matchesSearch({ title: "Øresund bridge" }, "oresund"), true);
});

test("matchesSearch requires every word, in any order", () => {
  const row = { title: "Dark mode", description: "for the board" };
  assert.equal(matchesSearch(row, "mode dark"), true);
  assert.equal(matchesSearch(row, "dark board"), true);
  assert.equal(matchesSearch(row, "dark mobile"), false);
  assert.equal(matchesSearch(row, "   "), true);
});

test("parseSimilar drops blank and duplicated rows", () => {
  const rows = parseSimilar(
    {
      similar: [
        { id: "1", title: "Dark mode", votes: 2 },
        { id: "1", title: "Dark mode", votes: 2 },
        { id: "", title: "No id", votes: 0 },
        { id: "2", title: "   ", votes: 0 },
      ],
    },
    "dark"
  );
  assert.deepEqual(rows, [{ id: "1", title: "Dark mode", votes: 2 }]);
});

import { parseEntries, parseSuggestions } from "../src/lib/widget-state.ts";

test("parseSuggestions drops malformed and duplicated rows", () => {
  const rows = parseSuggestions({ suggestions: [
    { id: "a", title: "Dark mode", description: "please", status: "planned", votes: "7", created_at: "2026-12-01T00:00:00.000Z" },
    { id: "a", title: "Duplicate id" },
    { id: "b" },
    { id: "c", title: "  " },
    null, "junk",
    { id: "d", title: "CSV export", status: "bogus", votes: NaN },
  ]});
  assert.deepEqual(rows.map((r) => r.id), ["a", "d"]);
  assert.equal(rows[0].votes, 7);
  assert.equal(rows[1].status, "open");
  assert.equal(rows[1].votes, 0);
  assert.equal(rows[1].description, "");
  assert.deepEqual(parseSuggestions(null), []);
  assert.deepEqual(parseSuggestions({ suggestions: "nope" }), []);
});

test("parseEntries drops malformed and duplicated rows", () => {
  const rows = parseEntries({ entries: [
    { id: "e1", title: "Shipped", body: "dark mode", published_at: "2026-12-01T00:00:00.000Z" },
    { id: "e1", title: "Duplicate" },
    { title: "No id" },
    { id: "e2", title: "Second", body: 42, published_at: 123 },
  ]});
  assert.deepEqual(rows.map((r) => r.id), ["e1", "e2"]);
  assert.equal(rows[1].body, "");
  assert.equal(rows[1].published_at, "");
  assert.deepEqual(parseEntries(undefined), []);
});

import { normalizeWidgetCfg } from "../src/lib/widget-state.ts";

test("normalizeWidgetCfg survives a malformed config payload", () => {
  assert.deepEqual(normalizeWidgetCfg(null), {
    accent_color: "#111111", widget_position: "bottom-right", theme: "light",
    language: "en", hide_badge: false, name: "Feedback",
  });
  const cfg = normalizeWidgetCfg({
    accent_color: "red; background:url(x)", widget_position: "top", theme: "solarized",
    language: "es-ES", hide_badge: "false", name: { toString: () => "x" },
  });
  assert.equal(cfg.accent_color, "#111111");
  assert.equal(cfg.widget_position, "bottom-right");
  assert.equal(cfg.theme, "light");
  assert.equal(cfg.language, "es");
  assert.equal(cfg.hide_badge, false);
  assert.equal(cfg.name, "Feedback");
  assert.equal(normalizeWidgetCfg({ accent_color: "#0af", name: "  Acme  " }).accent_color, "#0af");
  assert.equal(normalizeWidgetCfg({ name: "  Acme  " }).name, "Acme");
});

test("parseSimilar excludes the typed title across accents and dedupes titles", () => {
  const rows = parseSimilar({ similar: [
    { id: "1", title: "Configuración", votes: "7" },
    { id: "2", title: "Dark mode", votes: 3 },
    { id: "3", title: "dark  MODE", votes: 1 },
    { id: "4", title: "CSV export", votes: "9" },
  ]}, "configuracion");
  assert.deepEqual(rows.map((r) => r.id), ["2", "4"]);
  assert.equal(rows[1].votes, 9);
});

test("matchesSearch splits punctuated queries into words", () => {
  assert.equal(matchesSearch({ title: "Dark mode" }, "dark-mode"), true);
  assert.equal(matchesSearch({ title: "Node JS support" }, "node.js"), true);
  assert.equal(matchesSearch({ title: "Dark mode" }, "dark/light"), false);
  assert.equal(matchesSearch({ title: "Anything" }, "!!!"), true);
});

import { submitSucceeded } from "../src/lib/widget-state.ts";

test("submitSucceeded requires a 2xx non-error payload", () => {
  assert.equal(submitSucceeded(true, { ok: true, suggestion: { id: "x" } }), true);
  assert.equal(submitSucceeded(false, { error: "rate_limited" }), false);
  assert.equal(submitSucceeded(false, null), false);
  assert.equal(submitSucceeded(true, null), false);
  assert.equal(submitSucceeded(true, { error: "spam_detected" }), false);
});

test("matchesSearch folds ligatures and dotless i", () => {
  assert.equal(matchesSearch({ title: "ﬁle upload" }, "file"), true);
  assert.equal(matchesSearch({ title: "Istanbul ı" }, "istanbul i"), true);
  assert.equal(matchesSearch({ title: "Łódź" }, "lodz"), true);
});

test("countUnread does not count future-dated entries", () => {
  const now = Date.parse("2026-12-22T00:00:00.000Z");
  assert.equal(countUnread(["2026-12-25T00:00:00.000Z"], 0, now), 0);
  assert.equal(countUnread(["2026-12-21T00:00:00.000Z"], 0, now), 1);
});

test("applyVoteDelta survives NaN inputs", () => {
  assert.equal(applyVoteDelta(NaN, 1), 1);
  assert.equal(applyVoteDelta(3, NaN), 3);
});

test("parseVoted drops prototype-polluting keys", () => {
  assert.deepEqual(
    parseVoted('{"__proto__":true,"constructor":true,"real-id":true}'),
    { "real-id": true }
  );
});

test("normalizeWidgetCfg caps the project name on grapheme boundaries", () => {
  const cfg = normalizeWidgetCfg({ name: "a".repeat(79) + "👨‍👩‍👧‍👦" + "overflow" });
  assert.equal(cfg.name.endsWith("👨‍👩‍👧‍👦"), true);
  assert.equal(cfg.name.isWellFormed(), true);
});

import { mergeWidgetCfg } from "../src/lib/widget-state.ts";

test("mergeWidgetCfg keeps explicit embed overrides over fetched config", () => {
  // The loader passes data-feedloop-theme/lang overrides in the
  // iframe URL, but load() replaced the whole config with the
  // fetched project config, so overrides flashed then reverted.
  const fetched = {
    accent_color: "#ff0000", widget_position: "bottom-left", theme: "light",
    language: "en", hide_badge: true, name: "Acme",
  };
  const merged = mergeWidgetCfg(fetched, { theme: "dark", language: "es" });
  assert.equal(merged.theme, "dark");
  assert.equal(merged.language, "es");
  assert.equal(merged.accent_color, "#ff0000");
  assert.equal(merged.name, "Acme");
  assert.equal(merged.hide_badge, true);
  // Explicit hide_badge=false and no overrides at all.
  assert.equal(mergeWidgetCfg(fetched, { hide_badge: false }).hide_badge, false);
  assert.deepEqual(mergeWidgetCfg(fetched, {}), {
    accent_color: "#ff0000", widget_position: "bottom-left", theme: "light",
    language: "en", hide_badge: true, name: "Acme",
  });
  // Invalid override values fall back to the fetched config.
  assert.equal(mergeWidgetCfg(fetched, { theme: "solarized" }).theme, "light");
  assert.equal(mergeWidgetCfg(fetched, { accent_color: "red" }).accent_color, "#ff0000");
});

test("normalizeWidgetCfg tolerates hand-edited case, padding and string flags", () => {
  const cfg = normalizeWidgetCfg({
    accent_color: " #0af ",
    widget_position: "Bottom-Left",
    theme: " Dark ",
    language: "es-ES",
    hide_badge: "true",
    name: "Evil\u202e name\nline",
  });
  assert.equal(cfg.accent_color, "#0af");
  assert.equal(cfg.widget_position, "bottom-left");
  assert.equal(cfg.theme, "dark");
  assert.equal(cfg.language, "es");
  assert.equal(cfg.hide_badge, true);
  assert.equal(cfg.name, "Evil name line");
  assert.equal(normalizeWidgetCfg({ hide_badge: "false" }).hide_badge, false);
});

test("widget vote counts cap absurd payload values", () => {
  // The server caps stored counts, but a proxy/hand-edited payload
  // carrying 1e21 rendered in scientific notation on the button.
  assert.equal(confirmedVoteCount({ votes: 1e21 }), 1_000_000);
  assert.equal(applyVoteDelta(1e21, 1), 1_000_000);
  assert.equal(
    parseSuggestions({
      suggestions: [{ id: "s1", title: "Dark mode", votes: 1e21 }],
    })[0].votes,
    1_000_000
  );
});

test("widget row parsers cap row counts and text lengths", () => {
  // The server limits lists (200 suggestions / 50 entries / 3
  // similar) and caps text, but the widget trusted the payload: a
  // proxy or hand-edited response with 10k rows of 50k-char titles
  // froze the embed on the customer's page.
  const many = Array.from({ length: 300 }, (_, i) => ({
    id: `s${i}`,
    title: "x".repeat(500),
    description: "y".repeat(5000),
  }));
  const suggestions = parseSuggestions({ suggestions: many });
  assert.equal(suggestions.length, 200);
  assert.equal(suggestions[0].title.length, 140);
  assert.equal(suggestions[0].description.length, 2000);
  const entries = parseEntries({
    entries: many.map((r) => ({ ...r, body: "z".repeat(9000) })),
  });
  assert.equal(entries.length, 50);
  assert.equal(entries[0].body.length, 5000);
  const similar = parseSimilar(
    { similar: many.map((r, i) => ({ ...r, title: `idea ${i} ${r.title}` })) },
    "unrelated"
  );
  assert.equal(similar.length, 10);
  assert.equal(similar[0].title.length, 140);
});

test("parseVoted caps entry count and key length", () => {
  // Corrupted/hand-edited localStorage with tens of thousands of
  // entries was parsed and kept whole on every widget load.
  const many = Object.fromEntries(
    Array.from({ length: 5000 }, (_, i) => [`s${i}`, true])
  );
  assert.equal(Object.keys(parseVoted(JSON.stringify(many))).length, 1000);
  const longKey = "x".repeat(500);
  assert.deepEqual(parseVoted(JSON.stringify({ [longKey]: true, ok: true })), {
    ok: true,
  });
});

test("mergeWidgetCfg canonicalises overrides like normalizeWidgetCfg does", () => {
  // normalizeWidgetCfg tolerates " Dark ", " #0af ", hide_badge
  // "true" and language names, but the override merge compared
  // strictly, so a hand-written iframe URL (?theme=Dark&lang=spanish
  // &hide_badge=true) silently lost every override to fetched config.
  const fetched = {
    accent_color: "#ff0000", widget_position: "bottom-right", theme: "light",
    language: "en", hide_badge: false, name: "Acme",
  };
  const merged = mergeWidgetCfg(fetched, {
    theme: " Dark ",
    widget_position: "Bottom-Left",
    accent_color: " #0af ",
    language: "spanish",
    hide_badge: "true",
    name: " Evil\u202e Co ",
  });
  assert.equal(merged.theme, "dark");
  assert.equal(merged.widget_position, "bottom-left");
  assert.equal(merged.accent_color, "#0af");
  assert.equal(merged.language, "es");
  assert.equal(merged.hide_badge, true);
  assert.equal(merged.name, "Evil Co");
  // The loader's hide_badge=1 spelling works as an override too,
  // and an unsupported language is not an override for English.
  assert.equal(mergeWidgetCfg(fetched, { hide_badge: "1" }).hide_badge, true);
  assert.equal(mergeWidgetCfg({ ...fetched, language: "es" }, { language: "fr" }).language, "es");
});

test("widget row parsers trim ids/dates and strip bidi/control text", () => {
  // The server cleans titles, but the widget defence trusted the
  // payload text itself: a bidi override in a title rendered the
  // card reversed, and a padded id was sent back on vote and
  // missed the suggestion document.
  const rows = parseSuggestions({
    suggestions: [{
      id: " s1 ", project_id: " p1 ", title: " \u202eDark mode ",
      description: "line\u0007bell", status: "planned", votes: 2,
      created_at: " 2026-12-01T00:00:00.000Z ",
    }],
  });
  assert.equal(rows[0].id, "s1");
  assert.equal(rows[0].project_id, "p1");
  assert.equal(rows[0].title, "Dark mode");
  assert.equal(rows[0].description, "linebell");
  assert.equal(rows[0].created_at, "2026-12-01T00:00:00.000Z");
  const entries = parseEntries({
    entries: [{
      id: " e1 ", title: "\u202eShipped", body: "ok\u200b",
      suggestion_id: " s1 ", published_at: " 2026-12-01T00:00:00.000Z ",
    }],
  });
  assert.equal(entries[0].id, "e1");
  assert.equal(entries[0].title, "Shipped");
  assert.equal(entries[0].body, "ok");
  assert.equal(entries[0].suggestion_id, "s1");
  const similar = parseSimilar(
    { similar: [{ id: " s2 ", title: " \u202eDark mode ", votes: 1 }] },
    "unrelated"
  );
  assert.equal(similar[0].id, "s2");
  assert.equal(similar[0].title, "Dark mode");
});

test("submitSucceeded rejects an explicit ok:false payload", () => {
  // Only payload.error was checked, so a 200 { ok: false } from a
  // proxy/other endpoint cleared the form and showed "thanks" for
  // a suggestion that was never stored.
  assert.equal(submitSucceeded(true, { ok: false }), false);
  assert.equal(submitSucceeded(true, { ok: true }), true);
  assert.equal(submitSucceeded(true, { ok: true, suggestion: { id: "s1" } }), true);
});

test("parseSuggestions canonicalises status case and separators", () => {
  const rows = parseSuggestions({
    suggestions: [
      { id: "a", title: "One", status: " Planned " },
      { id: "b", title: "Two", status: "in-progress" },
      { id: "c", title: "Three", status: "bogus" },
    ],
  });
  assert.deepEqual(rows.map((r) => r.status), ["planned", "in_progress", "open"]);
});

test("widget config accepts alpha-hex accents by dropping alpha", () => {
  assert.equal(normalizeWidgetCfg({ accent_color: "#11223344" }).accent_color, "#112233");
  assert.equal(
    mergeWidgetCfg({ accent_color: "#ff0000" }, { accent_color: "#1234" }).accent_color,
    "#123"
  );
});

test("parseSimilar excludes the typed title across punctuation variants", () => {
  // Accent/case variants were excluded, but punctuation was not:
  // typing "dark-mode" prompted voting on the existing "Dark mode"
  // idea instead of recognising it as the exact idea already typed,
  // and "Dark mode!" / "dark mode" rendered as two dedup rows.
  const rows = parseSimilar({ similar: [
    { id: "1", title: "Dark mode", votes: 3 },
    { id: "2", title: "CSV export!", votes: 2 },
    { id: "3", title: "csv export", votes: 1 },
  ]}, "dark-mode");
  assert.deepEqual(rows.map((r) => r.id), ["2"]);
});

test("confirmedVoteCount rejects an explicit ok:false payload", () => {
  // submitSucceeded already treats ok:false as failure, but the
  // vote path only checked `error`: a 200 { ok: false, votes }
  // body confirmed the optimistic vote instead of reverting it.
  assert.equal(confirmedVoteCount({ ok: false, votes: 5 }), null);
  assert.equal(confirmedVoteCount({ ok: true, votes: 5 }), 5);
});

test("submitSucceeded rejects an array payload", () => {
  // An array is typeof "object" with no error/ok fields, so a 2xx
  // array body (proxy or misrouted endpoint) cleared the form and
  // showed "thanks" for a suggestion that was never stored.
  // sectionJson and the server isRecord already reject arrays.
  assert.equal(submitSucceeded(true, []), false);
  assert.equal(submitSucceeded(true, [{ ok: true }]), false);
});

test("normalizeWidgetCfg falls back when the name is only invisible characters", () => {
  // cleanTitle on the server strips blank fillers and tag
  // characters, but the widget name cleaner had its own weaker
  // strip list: a name of Hangul fillers or tag characters stayed
  // truthy and rendered a blank header instead of "Feedback".
  assert.equal(normalizeWidgetCfg({ name: "\u3164\u3164" }).name, "Feedback");
  assert.equal(normalizeWidgetCfg({ name: "\u{e0061}\u{e0062}" }).name, "Feedback");
  assert.equal(normalizeWidgetCfg({ name: "Acme \u200b Inc" }).name, "Acme Inc");
});

test("mergeWidgetCfg honours espanol/ingles language overrides", () => {
  // The override merge has its own language-name list: "ingles"
  // (how a Spanish embedder forces English) and "espanol" were not
  // on it, so the override silently lost to the fetched config.
  const fetchedEs = { language: "es", name: "Acme" };
  const fetchedEn = { language: "en", name: "Acme" };
  assert.equal(mergeWidgetCfg(fetchedEs, { language: "ingles" }).language, "en");
  assert.equal(mergeWidgetCfg(fetchedEn, { language: "espanol" }).language, "es");
});

test("parseEntries hides future-dated entries like the server does", () => {
  // The server filters future published_at (isPublished), and
  // countUnread already treats future entries as not-yet-unread,
  // but parseEntries kept them: a pre-scheduled or hand-edited
  // entry that reached the widget rendered as released news.
  const now = Date.parse("2026-12-31T00:00:00.000Z");
  const rows = parseEntries({
    entries: [
      { id: "past", title: "Shipped", body: "", published_at: "2026-12-30T00:00:00.000Z" },
      { id: "future", title: "Secret launch", body: "", published_at: "2027-01-15T00:00:00.000Z" },
      { id: "undated", title: "Undated", body: "", published_at: "" },
    ],
  }, now);
  assert.deepEqual(rows.map((r) => r.id), ["past", "undated"]);
});

test("widget config accepts bottom_left position spelling", () => {
  // Same snake_case hand-edit as the server: the iframe config and
  // the embed override both compared only the hyphenated value.
  assert.equal(normalizeWidgetCfg({ widget_position: "bottom_left" }).widget_position, "bottom-left");
  assert.equal(
    mergeWidgetCfg({ widget_position: "bottom-right" }, { widget_position: "bottom_left" }).widget_position,
    "bottom-left"
  );
});

test("widget config accepts numeric hide_badge", () => {
  assert.equal(normalizeWidgetCfg({ hide_badge: 1 }).hide_badge, true);
  assert.equal(normalizeWidgetCfg({ hide_badge: 0 }).hide_badge, false);
  assert.equal(mergeWidgetCfg({}, { hide_badge: 1 }).hide_badge, true);
});

test("widget row titles collapse spaces left around invisible characters", () => {
  // Same ordering bug as the server cleanTitle: collapse ran before
  // stripInvisible, leaving a double space in the rendered card.
  const rows = parseSuggestions({
    suggestions: [{ id: "1", title: "dark \u200b mode", status: "open", votes: 1 }],
  });
  assert.equal(rows[0]?.title, "dark mode");
});

test("widget config accepts dark_mode/DarkMode theme spellings", () => {
  assert.equal(normalizeWidgetCfg({ theme: "dark_mode" }).theme, "dark");
  assert.equal(normalizeWidgetCfg({ theme: "DarkMode" }).theme, "dark");
  assert.equal(mergeWidgetCfg({ theme: "light" }, { theme: "dark-mode" }).theme, "dark");
  assert.equal(mergeWidgetCfg({ theme: "dark" }, { theme: "light_mode" }).theme, "light");
});

test("widget config accepts bottomLeft/bottom.left position spellings", () => {
  assert.equal(normalizeWidgetCfg({ widget_position: "bottomLeft" }).widget_position, "bottom-left");
  assert.equal(
    mergeWidgetCfg({ widget_position: "bottom-right" }, { widget_position: "bottom.left" }).widget_position,
    "bottom-left"
  );
});

test("widget config accepts yes/no/on/off hide_badge spellings", () => {
  assert.equal(normalizeWidgetCfg({ hide_badge: "yes" }).hide_badge, true);
  assert.equal(normalizeWidgetCfg({ hide_badge: "on" }).hide_badge, true);
  // An explicit "no" override must win over a fetched true.
  assert.equal(mergeWidgetCfg({ hide_badge: true }, { hide_badge: "no" }).hide_badge, false);
  assert.equal(mergeWidgetCfg({ hide_badge: false }, { hide_badge: "off" }).hide_badge, false);
});

test("mergeWidgetCfg honours spa/espanol language overrides", () => {
  assert.equal(mergeWidgetCfg({ language: "en" }, { language: "spa" }).language, "es");
  assert.equal(mergeWidgetCfg({ language: "en" }, { language: "espanol" }).language, "es");
  assert.equal(mergeWidgetCfg({ language: "es" }, { language: "ingles" }).language, "en");
});

test("widget drops punctuation-only titles and names like the server", () => {
  // Server cleanTitle rejects titles with no letter/digit/symbol,
  // but the widget row cleaner kept "!!! ---" as a rendered card
  // and a punctuation-only project name as the header instead of
  // the "Feedback" fallback.
  assert.deepEqual(
    parseSuggestions({
      suggestions: [
        { id: "1", title: "!!! ---", status: "open", votes: 1 },
        { id: "2", title: "Real idea", status: "open", votes: 1 },
      ],
    }).map((r) => r.id),
    ["2"]
  );
  assert.deepEqual(
    parseEntries({
      entries: [{ id: "e1", title: "???", body: "x", published_at: "" }],
    }),
    []
  );
  assert.equal(normalizeWidgetCfg({ name: "!!!" }).name, "Feedback");
  assert.equal(mergeWidgetCfg({ name: "Acme" }, { name: "---" }).name, "Acme");
  // Emoji/symbol titles are visible and stay.
  assert.equal(normalizeWidgetCfg({ name: "🎉" }).name, "🎉");
});

test("parseSuggestions never renders discarded ideas", () => {
  // The server filters discarded rows and the vote route rejects
  // them, but a payload row that reached the widget still rendered
  // on the board (and was votable) with a "Discarded" tag.
  const rows = parseSuggestions({
    suggestions: [
      { id: "1", title: "Secret idea", status: "discarded", votes: 1 },
      { id: "2", title: "Also secret", status: " Discarded ", votes: 1 },
      { id: "3", title: "Public idea", status: "open", votes: 1 },
    ],
  });
  assert.deepEqual(rows.map((r) => r.id), ["3"]);
});

test("submit/vote success checks reject a stringly ok:false payload", () => {
  // A proxy or stringly-typed backend can send ok:"false"; strict
  // === false read it as success, clearing the form / keeping the
  // optimistic vote for a request that actually failed.
  assert.equal(submitSucceeded(true, { ok: "false" }), false);
  assert.equal(submitSucceeded(true, { ok: " False " }), false);
  assert.equal(submitSucceeded(true, { ok: "true" }), true);
  assert.equal(confirmedVoteCount({ ok: "false", votes: 5 }), null);
  assert.equal(confirmedVoteCount({ ok: "true", votes: 5 }), 5);
});

test("widget config accepts bare hex accents without the hash", () => {
  assert.equal(normalizeWidgetCfg({ accent_color: "0af" }).accent_color, "#0af");
  assert.equal(
    mergeWidgetCfg({ accent_color: "#ff0000" }, { accent_color: "00ff00" }).accent_color,
    "#00ff00"
  );
});

test("applyVoteDelta floors fractional counts like every other vote path", () => {
  // rowVotes/confirmedVoteCount/normalizeVotes all floor, but the
  // optimistic path kept fractions: a malformed 1.9 rendered "2.9"
  // on the vote button after one click.
  assert.equal(applyVoteDelta(1.9, 1), 2);
  assert.equal(applyVoteDelta(2.9, 0), 2);
  assert.equal(applyVoteDelta(3, 0.5), 3);
  assert.equal(applyVoteDelta(0, -0.5), 0);
});

test("parseSimilar never prompts to vote on a discarded idea", () => {
  // parseSuggestions drops discarded rows because they are
  // private and the vote route rejects them, but parseSimilar
  // did not: a discarded row in the payload rendered as a
  // clickable prompt, cleared the draft, then errored on vote.
  const rows = parseSimilar(
    {
      similar: [
        { id: "1", title: "Secret idea", votes: 3, status: "discarded" },
        { id: "2", title: "Dark mode", votes: 5, status: "planned" },
        { id: "3", title: "Discarded spelling", votes: 1, status: " Discarded " },
      ],
    },
    "dark"
  );
  assert.deepEqual(rows.map((r) => r.id), ["2"]);
});

test("widget rows treat blank fillers as spaces like the server", () => {
  // cleanTitle on the server turns blank fillers into a space,
  // so a filler-only title is dropped and "Dark<fill>mode"
  // reads "Dark mode". The widget row cleaner did neither: a
  // filler-only row rendered as a blank card (the Hangul filler
  // is a letter to the visible-character check).
  const rows = parseSuggestions({
    suggestions: [
      { id: "1", title: "\u3164\u3164\u3164", status: "open", votes: 1 },
      {
        id: "2",
        title: "Dark\u3164mode",
        description: "\u3164\u3164",
        status: "open",
        votes: 1,
      },
    ],
  });
  assert.deepEqual(rows.map((r) => r.id), ["2"]);
  assert.equal(rows[0].title, "Dark mode");
  assert.equal(rows[0].description, "");
});

test("widget success checks reject a numeric ok:0 payload", () => {
  // Stringly ok:"false" was already a failure, but ok:0 (and
  // ok:"0") from a proxy or older API read as success: the form
  // cleared with "thanks" for a suggestion never stored, and a
  // vote count was confirmed from a failed response.
  assert.equal(submitSucceeded(true, { ok: 0 }), false);
  assert.equal(submitSucceeded(true, { ok: "0" }), false);
  assert.equal(confirmedVoteCount({ ok: 0, votes: 5 }), null);
  assert.equal(submitSucceeded(true, { ok: 1 }), true);
  assert.equal(confirmedVoteCount({ ok: 1, votes: 5 }), 5);
});

test("parseVoted trims padded suggestion ids like every other id path", () => {
  // Row parsers trim ids, so a voted map written by an older
  // build (or hand-edited) with padded keys never matched the
  // board's ids: the vote button showed unvoted and clicking
  // sent an upvote the server already had.
  assert.deepEqual(
    parseVoted(JSON.stringify({ " abc ": true, def: true, "  ": true })),
    { abc: true, def: true }
  );
});

test("widget config accepts separator-less position spellings", () => {
  assert.equal(
    normalizeWidgetCfg({ widget_position: "bottomleft" }).widget_position,
    "bottom-left"
  );
  assert.equal(
    mergeWidgetCfg(
      { widget_position: "bottom-right" },
      { widget_position: "bottomleft" }
    ).widget_position,
    "bottom-left"
  );
});

test("formatEntryDate rejects impossible calendar dates instead of rolling over", () => {
  assert.equal(formatEntryDate("2026-02-30T00:00:00.000Z", "en"), "");
  assert.notEqual(formatEntryDate("2024-02-29T00:00:00.000Z", "en"), "");
});

test("widget config canonicalises rgb() accents like the server", () => {
  assert.equal(
    normalizeWidgetCfg({ accent_color: "rgb(255, 0, 0)" }).accent_color,
    "#ff0000"
  );
  assert.equal(
    mergeWidgetCfg(
      { accent_color: "#111111" },
      { accent_color: "rgba(0, 128, 255, 0.5)" }
    ).accent_color,
    "#0080ff"
  );
});

test("mergeWidgetCfg honours qualified language name overrides", () => {
  assert.equal(
    mergeWidgetCfg({ language: "en" }, { language: "Spanish (Latin America)" })
      .language,
    "es"
  );
  assert.equal(
    mergeWidgetCfg({ language: "es" }, { language: "English (US)" }).language,
    "en"
  );
});
