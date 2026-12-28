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

test("normalizeAppUrl treats schemeless loopback IPs as local http", () => {
  // The localhost check matched "127." followed by : / or end, which
  // a real 127.0.0.1 never satisfies, so a schemeless loopback app
  // URL got https and the snippet pointed at a TLS endpoint that
  // does not exist locally.
  assert.equal(normalizeAppUrl("127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(normalizeAppUrl("127.0.0.1"), "http://127.0.0.1");
  assert.equal(normalizeAppUrl("127.5.0.1:8080/app"), "http://127.5.0.1:8080/app");
  // Lookalike hosts stay https.
  assert.equal(normalizeAppUrl("127.0.0.1.evil.example"), "https://127.0.0.1.evil.example");
  assert.equal(normalizeAppUrl("localhost.evil.example"), "https://localhost.evil.example");
});

test("normalizeAppUrl repairs protocol-relative and dotted-host values", () => {
  // "//feedloop.example" is a protocol-relative URL an operator may
  // paste; prepending https:// made it https:////feedloop.example,
  // which URL parses as host "feedloop.example" only by luck of
  // slash collapsing. A dotted host with a path containing a colon
  // was misread as a scheme ("example.com:" is not a scheme).
  assert.equal(normalizeAppUrl("//feedloop.example"), "https://feedloop.example");
  assert.equal(normalizeAppUrl("//localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeAppUrl("feedloop.example/app"), "https://feedloop.example/app");
});

test("normalizeAppUrl treats schemeless private/LAN hosts as local http", () => {
  // Only localhost/127.x got http; a LAN dev deployment
  // (192.168.x, 10.x, 172.16-31.x, *.local, localhost.) was
  // repaired to https and the snippet pointed at a dead scheme.
  assert.equal(normalizeAppUrl("192.168.1.5:3000"), "http://192.168.1.5:3000");
  assert.equal(normalizeAppUrl("10.0.0.8:3000"), "http://10.0.0.8:3000");
  assert.equal(normalizeAppUrl("172.20.1.2:3000"), "http://172.20.1.2:3000");
  assert.equal(normalizeAppUrl("localhost.:3000"), "http://localhost.:3000");
  assert.equal(normalizeAppUrl("my-mac.local:3000"), "http://my-mac.local:3000");
  assert.equal(normalizeAppUrl("0.0.0.0:3000"), "http://0.0.0.0:3000");
  // Public hosts still get https, including 172.x outside the
  // private range and lookalike names.
  assert.equal(normalizeAppUrl("172.32.1.2:3000"), "https://172.32.1.2:3000");
  assert.equal(normalizeAppUrl("feedloop.example.com"), "https://feedloop.example.com");
  assert.equal(normalizeAppUrl("localhost.example.com"), "https://localhost.example.com");
});

test("normalizeAppUrl repairs schemeless loopback shorthand to http", () => {
  // Browsers resolve 127.1 / 0x7f000001 / 2130706433 to 127.0.0.1,
  // but the dotted-quad check missed them and repaired to https,
  // pointing the install snippet at a dead scheme in dev.
  assert.equal(normalizeAppUrl("127.1:3000"), "http://127.0.0.1:3000");
  assert.equal(normalizeAppUrl("0x7f000001:3000"), "http://127.0.0.1:3000");
  assert.equal(normalizeAppUrl("2130706433:3000"), "http://127.0.0.1:3000");
  assert.equal(normalizeAppUrl("example.com"), "https://example.com");
});

test("normalizeAppUrl treats link-local, CGNAT and private IPv6 hosts as local", () => {
  // isLocalHost covered RFC1918 + loopback, but a dev box reached
  // over Tailscale (100.64/10), link-local (169.254/16) or a
  // private IPv6 literal was repaired to https and the snippet
  // pointed at a dead scheme.
  assert.equal(normalizeAppUrl("100.64.1.2:3000"), "http://100.64.1.2:3000");
  assert.equal(normalizeAppUrl("100.127.1.2:3000"), "http://100.127.1.2:3000");
  assert.equal(normalizeAppUrl("169.254.1.2:3000"), "http://169.254.1.2:3000");
  assert.equal(normalizeAppUrl("[fd00::1]:3000"), "http://[fd00::1]:3000");
  assert.equal(normalizeAppUrl("[fe80::1]:3000"), "http://[fe80::1]:3000");
  // Just outside those ranges stays public https.
  assert.equal(normalizeAppUrl("100.128.1.2:3000"), "https://100.128.1.2:3000");
  assert.equal(normalizeAppUrl("[2001:db8::1]:3000"), "https://[2001:db8::1]:3000");
});
