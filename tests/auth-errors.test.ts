import { test } from "node:test";
import assert from "node:assert/strict";
import { authErrorMessage } from "../src/lib/auth-errors.ts";

test("authErrorMessage does not reveal whether the account exists", () => {
  // The login page showed the raw Firebase message
  // ("Firebase: Error (auth/user-not-found)."), which both looks
  // broken and tells an attacker which emails have accounts.
  const wrong = authErrorMessage({ code: "auth/wrong-password" });
  assert.equal(authErrorMessage({ code: "auth/user-not-found" }), wrong);
  assert.equal(authErrorMessage({ code: "auth/invalid-credential" }), wrong);
  assert.doesNotMatch(wrong, /firebase|auth\//i);
});

test("authErrorMessage maps the common Firebase failures", () => {
  assert.match(authErrorMessage({ code: "auth/email-already-in-use" }), /already exists/i);
  assert.match(authErrorMessage({ code: "auth/weak-password" }), /6 characters/i);
  assert.match(authErrorMessage({ code: "auth/invalid-email" }), /valid email/i);
  assert.match(authErrorMessage({ code: "auth/too-many-requests" }), /too many/i);
  assert.match(authErrorMessage({ code: "auth/network-request-failed" }), /network/i);
});

test("authErrorMessage falls back for unknown errors", () => {
  assert.match(authErrorMessage(new Error("boom")), /something went wrong/i);
  assert.match(authErrorMessage(null), /something went wrong/i);
  assert.match(authErrorMessage({ code: "auth/internal-error" }), /something went wrong/i);
});
