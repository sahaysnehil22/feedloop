/**
 * Human message for a Firebase Auth failure. The login page showed
 * the raw error ("Firebase: Error (auth/user-not-found)."), which
 * looks broken and reveals whether an email has an account.
 * Credential failures deliberately share one message.
 */
export function authErrorMessage(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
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
      return "Email sign-in is not enabled for this app.";
    default:
      return "Something went wrong. Try again.";
  }
}
