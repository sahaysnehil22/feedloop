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
