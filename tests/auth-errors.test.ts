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

test("authErrorMessage covers credential variants and config failures", () => {
  // Newer Firebase backends report invalid-login-credentials, which
  // fell through to "Something went wrong" instead of the shared
  // credential message; config/storage failures told the user to
  // retry an action that can never succeed as-is.
  const wrong = authErrorMessage({ code: "auth/wrong-password" });
  assert.equal(authErrorMessage({ code: "auth/invalid-login-credentials" }), wrong);
  assert.match(authErrorMessage({ code: "auth/missing-email" }), /valid email/i);
  assert.match(authErrorMessage({ code: "auth/missing-password" }), /password/i);
  assert.match(authErrorMessage({ code: "auth/web-storage-unsupported" }), /browser|storage|private/i);
  assert.match(authErrorMessage({ code: "auth/unauthorized-domain" }), /not enabled|configuration|domain/i);
  assert.match(authErrorMessage({ code: "auth/invalid-api-key" }), /not enabled|configuration/i);
  assert.match(authErrorMessage({ code: "auth/quota-exceeded" }), /too many|wait/i);
});

import { isUnknownAccountError } from "../src/lib/auth-errors.ts";

test("isUnknownAccountError hides account existence on password reset", () => {
  // The reset flow must answer identically whether or not the
  // email has an account, like the credential message does.
  assert.equal(isUnknownAccountError({ code: "auth/user-not-found" }), true);
  assert.equal(isUnknownAccountError({ code: "auth/invalid-credential" }), true);
  assert.equal(isUnknownAccountError({ code: "auth/invalid-email" }), false);
  assert.equal(isUnknownAccountError(null), false);
});

test("authErrorMessage maps the password-policy failure", () => {
  // Projects with a Firebase password policy report
  // password-does-not-meet-requirements, not weak-password; it
  // fell through to "Something went wrong" on sign-up.
  assert.match(
    authErrorMessage({ code: "auth/password-does-not-meet-requirements" }),
    /password/i
  );
  assert.doesNotMatch(
    authErrorMessage({ code: "auth/password-does-not-meet-requirements" }),
    /something went wrong/i
  );
});

test("authErrorMessage recovers the code from message-only errors", () => {
  // Serialised/wrapped failures lose the .code property and keep
  // only "Firebase: Error (auth/too-many-requests)." — those all
  // fell through to the generic message. A bare code string and a
  // padded code are the same failure too.
  assert.match(
    authErrorMessage(new Error("Firebase: Error (auth/too-many-requests).")),
    /too many/i
  );
  assert.match(authErrorMessage("auth/network-request-failed"), /network/i);
  assert.match(authErrorMessage({ code: " auth/invalid-email " }), /valid email/i);
  assert.equal(
    isUnknownAccountError(new Error("Firebase: Error (auth/user-not-found).")),
    true
  );
  // No code anywhere still falls back, and never leaks the raw text.
  assert.match(authErrorMessage(new Error("boom auth/whatever")), /something went wrong/i);
});

test("authErrorMessage maps password-reset continue-uri config failures", () => {
  // sendPasswordResetEmail reports a misconfigured continue URL
  // with these codes; they fell through to the generic message,
  // so the owner retried a reset that can never succeed as-is.
  for (const code of [
    "auth/invalid-continue-uri",
    "auth/missing-continue-uri",
    "auth/unauthorized-continue-uri",
  ]) {
    assert.equal(
      authErrorMessage({ code }),
      "Email sign-in is not enabled for this app."
    );
  }
});
