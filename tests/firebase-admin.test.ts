import { test } from "node:test";
import assert from "node:assert/strict";
import { adminDb } from "../src/lib/firebase-admin.ts";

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
