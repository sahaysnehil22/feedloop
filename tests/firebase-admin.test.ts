import { test } from "node:test";
import assert from "node:assert/strict";
import { adminDb, normalizeServiceAccount } from "../src/lib/firebase-admin.ts";

test("adminDb returns null instead of throwing on malformed credentials", () => {
  // Only unparseable JSON was caught: valid JSON with the wrong shape
  // (a truncated paste, a JSON array) made cert() throw inside every
  // API route, surfacing as an HTML 500 instead of db_error JSON.
  for (const raw of ["not json", "[]", "42", JSON.stringify({ foo: 1 })]) {
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY = raw;
    assert.equal(adminDb(), null, raw);
  }
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = "";
  assert.equal(adminDb(), null);
});

test("normalizeServiceAccount repairs escaped newlines in private_key", () => {
  // Pasting the service-account JSON through env UIs commonly
  // double-escapes the key: private_key arrives with literal
  // backslash-n instead of newlines and cert() rejects it, so the
  // whole public API answered db_error on a correctly set env var.
  const raw = JSON.stringify({
    project_id: "demo",
    client_email: "a@b.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n",
  });
  const creds = normalizeServiceAccount(raw);
  assert.equal(creds?.private_key, "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n");
  assert.equal(normalizeServiceAccount("not json"), null);
  assert.equal(normalizeServiceAccount(JSON.stringify({ foo: 1 })), null);
});
