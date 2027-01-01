import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareChangelog,
  compareSuggestions,
  isDiscarded,
  normalizeVotes,
  nextVoteCount,
  publicChangelogEntry,
  publicSuggestion,
} from "../src/lib/public-rows.ts";

test("publicSuggestion fills defaults for missing or mistyped fields", () => {
  assert.deepEqual(publicSuggestion("s1", {}), {
    id: "s1",
    title: "",
    description: "",
    status: "open",
    votes: 0,
    created_at: "",
  });
  const row = publicSuggestion("s2", {
    title: "Dark mode",
    description: 42,
    status: "bogus",
    votes: "7",
    created_at: { seconds: 0 },
  });
  assert.equal(row.description, "");
  assert.equal(row.status, "open");
  assert.equal(row.votes, 7);
  assert.equal(row.created_at, "1970-01-01T00:00:00.000Z");
});

test("normalizeVotes never yields NaN, negatives or fractions", () => {
  assert.equal(normalizeVotes(undefined), 0);
  assert.equal(normalizeVotes(NaN), 0);
  assert.equal(normalizeVotes("many"), 0);
  assert.equal(normalizeVotes(true), 0);
  assert.equal(normalizeVotes(-3), 0);
  assert.equal(normalizeVotes(2.9), 2);
});

test("discarded check reads the raw status before normalisation", () => {
  assert.equal(isDiscarded({ status: "discarded" }), true);
  assert.equal(isDiscarded({ status: "open" }), false);
  assert.equal(isDiscarded({}), false);
});

test("compareSuggestions sorts by votes, then newest, dateless last", () => {
  const rows = [
    publicSuggestion("old-popular", { votes: 5, created_at: "2026-01-01T00:00:00.000Z" }),
    publicSuggestion("new-popular", { votes: 5, created_at: "2026-06-01T00:00:00.000Z" }),
    publicSuggestion("dateless-popular", { votes: 5 }),
    publicSuggestion("quiet", { votes: 1, created_at: "2026-12-01T00:00:00.000Z" }),
  ].sort(compareSuggestions);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["new-popular", "old-popular", "dateless-popular", "quiet"]
  );
});

test("compareChangelog puts entries with bad dates last, not first", () => {
  const rows = [
    publicChangelogEntry("bad-date", { title: "x", published_at: "not-a-date-object" }),
    publicChangelogEntry("dated", { title: "y", published_at: { seconds: 0 } }),
  ];
  assert.equal(rows[0].published_at, "");
  assert.deepEqual(rows.sort(compareChangelog).map((r) => r.id), ["dated", "bad-date"]);
  assert.equal(publicChangelogEntry("e", {}).body, "");
});

test("nextVoteCount survives a malformed stored vote count", () => {
  // The vote route used `typeof votes === "number" ? votes : 0`, so a
  // stored NaN was written back as NaN and a string "7" reset to 1.
  assert.equal(nextVoteCount(NaN, "up", false), 1);
  assert.equal(nextVoteCount("7", "up", false), 8);
  assert.equal(nextVoteCount(-3, "up", false), 1);
  assert.equal(nextVoteCount(2.9, "down", true), 1);
  assert.equal(nextVoteCount(0, "down", true), 0);
  assert.equal(nextVoteCount(5, "up", true), 5);
  assert.equal(nextVoteCount(5, "down", false), 5);
});

test("compareSuggestions breaks exact ties deterministically by id", () => {
  // Same votes and same timestamp: order used to depend on whatever
  // order Firestore returned, so the board could reshuffle on reload.
  const a = publicSuggestion("b-id", { votes: 5, created_at: "2026-01-01T00:00:00.000Z" });
  const b = publicSuggestion("a-id", { votes: 5, created_at: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual([a, b].sort(compareSuggestions).map((r) => r.id), ["a-id", "b-id"]);
  assert.deepEqual([b, a].sort(compareSuggestions).map((r) => r.id), ["a-id", "b-id"]);
});

import { isPublished } from "../src/lib/public-rows.ts";

test("isPublished hides future-dated changelog entries", () => {
  const now = Date.parse("2026-12-22T00:00:00.000Z");
  const base = { id: "e", title: "T", body: "" };
  assert.equal(isPublished({ ...base, published_at: "2026-12-25T00:00:00.000Z" }, now), false);
  assert.equal(isPublished({ ...base, published_at: "2026-12-21T00:00:00.000Z" }, now), true);
  assert.equal(isPublished({ ...base, published_at: "" }, now), true);
});

import { canLinkToChangelog } from "../src/lib/public-rows.ts";

test("canLinkToChangelog allows unlaunched suggestions, not discarded", () => {
  // The publish form only offered already-launched suggestions, so
  // the idea you just shipped (in_progress) could not be linked and
  // the setStatus(..., "launched") on publish was a no-op.
  assert.equal(canLinkToChangelog("open"), true);
  assert.equal(canLinkToChangelog("planned"), true);
  assert.equal(canLinkToChangelog("in_progress"), true);
  assert.equal(canLinkToChangelog("launched"), true);
  assert.equal(canLinkToChangelog("discarded"), false);
});

test("public rows cap hand-edited oversized text at form limits", () => {
  const s = publicSuggestion("s1", { title: "x".repeat(500), description: "y".repeat(5000), status: "open", votes: 1 });
  assert.equal([...s.title].length, 140);
  assert.equal([...s.description].length, 2000);
  const e = publicChangelogEntry("e1", { title: "x".repeat(500), body: "y".repeat(9000) });
  assert.equal([...e.title].length, 140);
  assert.equal([...e.body].length, 5000);
});

import { normalizeStatus } from "../src/lib/public-rows.ts";

test("status normalisation tolerates hand-edited case and padding", () => {
  // A console edit to "Discarded" / " planned " fell back to "open":
  // the discarded idea stayed on the public board and votable.
  assert.equal(normalizeStatus("Discarded"), "discarded");
  assert.equal(normalizeStatus(" planned "), "planned");
  assert.equal(normalizeStatus("IN_PROGRESS"), "in_progress");
  assert.equal(normalizeStatus("bogus"), "open");
  assert.equal(isDiscarded({ status: "Discarded" }), true);
  assert.equal(isDiscarded({ status: " discarded " }), true);
  assert.equal(isDiscarded({ status: "open" }), false);
});

import { mergeNotes, publicNote } from "../src/lib/public-rows.ts";

test("publicNote caps hand-edited bodies and mergeNotes keeps local adds", () => {
  // A megabyte hand-edited note body rendered whole in the
  // dashboard; adding a note while the list was still loading
  // created a one-item list, so existing notes never appeared
  // (or the fetch landed after and the new note vanished).
  const note = publicNote("n1", "s1", { body: "x".repeat(5000), created_at: "2026-01-01T00:00:00Z" });
  assert.equal(note.body.length, 2000);
  assert.equal(note.suggestion_id, "s1");
  assert.equal(publicNote("n2", "s1", { body: 42 }).body, "");
  const fetched = [
    { id: "a", suggestion_id: "s1", body: "old", created_at: "2026-01-01T00:00:00.000Z" },
    { id: "b", suggestion_id: "s1", body: "older", created_at: "2025-12-31T00:00:00.000Z" },
  ];
  const local = [
    { id: "c", suggestion_id: "s1", body: "just added", created_at: "2026-01-02T00:00:00.000Z" },
    { id: "a", suggestion_id: "s1", body: "old", created_at: "2026-01-01T00:00:00.000Z" },
  ];
  assert.deepEqual(mergeNotes(fetched, local).map((n) => n.id), ["b", "a", "c"]);
  assert.deepEqual(mergeNotes(fetched, undefined).map((n) => n.id), ["b", "a"]);
});

test("public titles collapse to one line like API-submitted titles", () => {
  // POST titles go through cleanTitle, but a hand-edited document
  // title with newlines/tabs was served raw as a multi-line card.
  assert.equal(publicSuggestion("x", { title: "dark\nmode\t please" }).title, "dark mode please");
  assert.equal(publicChangelogEntry("y", { title: "v2\nshipped" }).title, "v2 shipped");
  // Descriptions and bodies keep their line breaks.
  assert.equal(publicSuggestion("x", { title: "t", description: "a\nb" }).description, "a\nb");
});

test("normalizeVotes caps absurd stored counts", () => {
  // A hand-edited 1e21 was served raw and rendered in scientific
  // notation on the vote button; no board has that many voters.
  assert.equal(normalizeVotes(1e21), 1_000_000);
  assert.equal(normalizeVotes("999999999"), 1_000_000);
  assert.equal(normalizeVotes(999_999), 999_999);
  assert.equal(nextVoteCount(1e21, "up", false), 1_000_000);
  assert.equal(nextVoteCount(1e21, "down", true), 999_999);
});

import { resolveNewsLink } from "../src/lib/public-rows.ts";

test("resolveNewsLink drops stale or discarded links at publish time", () => {
  // The select value outlived its suggestion: deleting or
  // discarding the linked idea after choosing it published a
  // dangling suggestion_id, then errored flipping its status.
  const list = [
    { id: "a", status: "planned" as const },
    { id: "b", status: "discarded" as const },
  ];
  assert.equal(resolveNewsLink("a", list), "a");
  assert.equal(resolveNewsLink("b", list), null);
  assert.equal(resolveNewsLink("gone", list), null);
  assert.equal(resolveNewsLink("", list), null);
});

test("normalizeStatus accepts separator variants of in_progress", () => {
  // Hand-edited console values use the natural spellings
  // "in-progress" / "in progress"; both fell back to "open" and
  // the idea vanished from the roadmap column.
  assert.equal(normalizeStatus("in-progress"), "in_progress");
  assert.equal(normalizeStatus("In Progress"), "in_progress");
  assert.equal(normalizeStatus(" planned "), "planned");
  assert.equal(normalizeStatus("bogus"), "open");
});

test("normalizeStatus accepts camelCase and dotted in_progress spellings", () => {
  // Separator/case variants were canonicalised, but the natural JS
  // spelling a hand-edit in the Firebase console produces --
  // "inProgress" -- lowercased to "inprogress" and fell back to
  // "open", emptying the roadmap column. Dotted and doubled
  // separators missed the same way.
  assert.equal(normalizeStatus("inProgress"), "in_progress");
  assert.equal(normalizeStatus("InProgress"), "in_progress");
  assert.equal(normalizeStatus("in.progress"), "in_progress");
  assert.equal(normalizeStatus("in__progress"), "in_progress");
  assert.equal(normalizeStatus("bogus"), "open");
});

test("normalizeStatus strips stray punctuation around the status", () => {
  // "planned." was handled, but "planned!", "(planned)" and
  // "in progress:" still fell back to "open" and emptied the
  // roadmap column for a hand-edited document.
  assert.equal(normalizeStatus("planned!"), "planned");
  assert.equal(normalizeStatus("(planned)"), "planned");
  assert.equal(normalizeStatus("in progress:"), "in_progress");
  assert.equal(normalizeStatus("[launched]"), "launched");
  assert.equal(normalizeStatus("bogus!"), "open");
});

test("resolveNewsLink trims a padded suggestion id", () => {
  // Ids are trimmed everywhere else (widget row parsers), but a
  // padded select value (" a ") matched nothing here, so the
  // publish silently dropped the link and never launched the idea.
  const list = [
    { id: "a", status: "planned" as const },
    { id: " b ", status: "open" as const },
    { id: "c", status: "discarded" as const },
  ];
  assert.equal(resolveNewsLink(" a ", list), "a");
  assert.equal(resolveNewsLink("b", list), "b");
  assert.equal(resolveNewsLink("   ", list), null);
  assert.equal(resolveNewsLink(" c ", list), null);
});
