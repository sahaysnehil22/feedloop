import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeAppUrl } from "../src/lib/app-url.ts";

test("normalizeAppUrl strips trailing slashes so snippets never get //loader.js", () => {
  assert.equal(normalizeAppUrl("https://feedloop.example"), "https://feedloop.example");
  assert.equal(normalizeAppUrl("https://feedloop.example/"), "https://feedloop.example");
  assert.equal(normalizeAppUrl("https://feedloop.example///"), "https://feedloop.example");
  assert.equal(normalizeAppUrl("  https://feedloop.example/  "), "https://feedloop.example");
  // A subpath deployment keeps its path, minus the trailing slash.
  assert.equal(normalizeAppUrl("https://example.com/feedloop/"), "https://example.com/feedloop");
});

test("normalizeAppUrl falls back to localhost when unset or blank", () => {
  assert.equal(normalizeAppUrl(undefined), "http://localhost:3000");
  assert.equal(normalizeAppUrl(""), "http://localhost:3000");
  assert.equal(normalizeAppUrl("   "), "http://localhost:3000");
  assert.equal(normalizeAppUrl("/"), "http://localhost:3000");
});

test("normalizeAppUrl repairs a schemeless host and rejects non-http schemes", () => {
  // "feedloop.example.com" in env produced a relative snippet src
  // that 404s on the customer's own site.
  assert.equal(normalizeAppUrl("feedloop.example.com"), "https://feedloop.example.com");
  assert.equal(normalizeAppUrl("localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeAppUrl("localhost:4000"), "http://localhost:4000");
  assert.equal(normalizeAppUrl("javascript:alert(1)"), "http://localhost:3000");
  assert.equal(normalizeAppUrl("ftp://example.com"), "http://localhost:3000");
  // Query/hash would land before the appended /loader.js and break it.
  assert.equal(normalizeAppUrl("https://example.com/app?x=1#top"), "https://example.com/app");
});
