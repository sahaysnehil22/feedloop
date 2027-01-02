/**
 * Human message for a Firebase Auth failure. The login page showed
 * the raw error ("Firebase: Error (auth/user-not-found)."), which
 * looks broken and reveals whether an email has an account.
 * Credential failures deliberately share one message.
 */
function authErrorCode(err: unknown): string {
  if (typeof err === "object" && err !== null && "code" in err) {
    return String((err as { code: unknown }).code).trim().toLowerCase();
  }
  // Serialised/wrapped failures lose .code and keep only the
  // message ("Firebase: Error (auth/too-many-requests)."), or
  // arrive as the bare code string; recover the code from either
  // instead of falling through to the generic message.
  const text =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? err.message
        : "";
  return /auth\/[a-z][a-z-]*/.exec(text)?.[0] ?? "";
}

/**
 * True when the failure only means "no such account". Password
 * reset treats it as success so the response never reveals
 * whether an email is registered.
 */
export function isUnknownAccountError(err: unknown): boolean {
  const code = authErrorCode(err);
  return code === "auth/user-not-found" || code === "auth/invalid-credential";
}

export function authErrorMessage(err: unknown): string {
  const code = authErrorCode(err);
  switch (code) {
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "Email or password is incorrect.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in.";
    case "auth/weak-password":
      return "Password is too weak — use at least 6 characters.";
    case "auth/password-does-not-meet-requirements":
      // Projects with a Firebase password policy report this
      // instead of weak-password; the exact rules are the
      // project's, so point at length/mix without inventing them.
      return "Password does not meet the requirements — use a longer password with a mix of letters, numbers and symbols.";
    case "auth/invalid-email":
    case "auth/missing-email":
      return "Enter a valid email address.";
    case "auth/missing-password":
      return "Enter your password.";
    case "auth/too-many-requests":
    case "auth/quota-exceeded":
      return "Too many attempts. Wait a bit and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/user-disabled":
      return "This account has been disabled.";
    case "auth/web-storage-unsupported":
      // Private-mode / storage-blocked browsers: retrying the same
      // submit can never succeed, so say what to change instead.
      return "This browser is blocking the storage sign-in needs. Try a regular (non-private) window.";
    case "auth/operation-not-allowed":
    case "auth/unauthorized-domain":
    case "auth/invalid-api-key":
    case "auth/app-not-authorized":
    // Password-reset continue-URL misconfiguration: retrying the
    // same reset can never succeed until the app is fixed.
    case "auth/invalid-continue-uri":
    case "auth/missing-continue-uri":
    case "auth/unauthorized-continue-uri":
      return "Email sign-in is not enabled for this app.";
    default:
      return "Something went wrong. Try again.";
  }
}
