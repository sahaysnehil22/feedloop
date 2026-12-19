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
