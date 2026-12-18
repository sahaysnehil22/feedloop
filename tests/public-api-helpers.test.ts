import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanStr,
  looksSpam,
  rateLimitBucket,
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
});
