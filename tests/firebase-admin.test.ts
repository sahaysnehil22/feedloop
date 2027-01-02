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

test("normalizeServiceAccount survives common env paste shapes", () => {
  // A BOM from a Windows editor, surrounding quotes from a shell
  // export, and padded fields each made a correctly-set env var
  // answer db_error; blank fields passed shape checks to cert().
  const good = { project_id: "p", client_email: "a@b.example", private_key: "k" };
  assert.equal(normalizeServiceAccount("\ufeff" + JSON.stringify(good))?.project_id, "p");
  assert.equal(normalizeServiceAccount("'" + JSON.stringify(good) + "'")?.project_id, "p");
  assert.equal(normalizeServiceAccount('"' + JSON.stringify(good).replace(/"/g, '\\"') + '"')?.project_id, "p");
  const padded = normalizeServiceAccount(JSON.stringify({
    project_id: " p ", client_email: " a@b.example ", private_key: " k ",
  }));
  assert.equal(padded?.project_id, "p");
  assert.equal(padded?.client_email, "a@b.example");
  assert.equal(padded?.private_key, "k");
  assert.equal(normalizeServiceAccount(JSON.stringify({ ...good, project_id: "  " })), null);
  assert.equal(normalizeServiceAccount(JSON.stringify({ ...good, private_key: "" })), null);
});

test("normalizeServiceAccount repairs escaped CRLF in private_key", () => {
  // The escaped-newline repair only handled \n: a key whose line
  // endings were CRLF before escaping (Windows-generated JSON,
  // some env UIs) kept a literal backslash-r before every newline
  // and cert() rejected it, so the API answered db_error.
  const raw = JSON.stringify({
    project_id: "demo",
    client_email: "a@b.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\\r\\nABC\\r\\n-----END PRIVATE KEY-----",
  });
  assert.equal(
    normalizeServiceAccount(raw)?.private_key,
    "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----"
  );
});

test("normalizeServiceAccount accepts camelCase field names", () => {
  // cert()'s own types declare the camelCase shape, and some env
  // tools emit it; only snake_case counted, so a correctly-set var
  // answered db_error.
  const creds = normalizeServiceAccount(JSON.stringify({
    projectId: "demo",
    clientEmail: "a@b.iam.gserviceaccount.com",
    privateKey: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----",
  }));
  assert.equal(creds?.project_id, "demo");
  assert.equal(creds?.client_email, "a@b.iam.gserviceaccount.com");
  assert.match(creds?.private_key ?? "", /BEGIN PRIVATE KEY-----\nABC/);
});

test("normalizeServiceAccount canonicalises the camelCase fields cert() reads first", () => {
  // firebase-admin's ServiceAccount constructor copies camelCase
  // before snake_case (copyAttr prefers `privateKey`), so leaving
  // the original escaped privateKey in the returned object shadowed
  // the repaired private_key and cert() still rejected the key.
  const creds = normalizeServiceAccount(JSON.stringify({
    projectId: " demo ",
    clientEmail: " a@b.iam.gserviceaccount.com ",
    privateKey: "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----",
  })) as Record<string, unknown> | null;
  assert.equal(creds?.projectId, "demo");
  assert.equal(creds?.clientEmail, "a@b.iam.gserviceaccount.com");
  assert.equal(
    creds?.privateKey,
    "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----"
  );
});
