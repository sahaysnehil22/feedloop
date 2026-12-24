import { initializeApp, cert, getApps, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

export { toISO } from "./time.ts";

/**
 * Server-only Firebase Admin SDK (bypasses Firestore rules).
 * Use ONLY inside API routes. Credentials come from the
 * FIREBASE_SERVICE_ACCOUNT_KEY env var (the service-account JSON
 * as a single-line string). Returns null when not configured.
 */
let app: App | null = null;

export interface NormalizedServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

/**
 * Parse the service-account env var, or null when unusable.
 * Pasting the JSON through env UIs commonly double-escapes the
 * private key (literal backslash-n instead of newlines), which
 * cert() rejects — the whole public API then answered db_error on
 * a correctly set env var. Repair that one field; validate the
 * shape cert() needs so wrong-shape JSON is null, not a throw.
 */
export function normalizeServiceAccount(raw: string): NormalizedServiceAccount | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const creds = parsed as Record<string, unknown>;
  if (
    typeof creds.project_id !== "string" ||
    typeof creds.client_email !== "string" ||
    typeof creds.private_key !== "string"
  ) {
    return null;
  }
  return {
    ...creds,
    project_id: creds.project_id,
    client_email: creds.client_email,
    private_key: creds.private_key.replace(/\\n/g, "\n"),
  };
}

export function adminDb(): Firestore | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || "";
  if (!raw) return null;
  if (!app) {
    try {
      const creds = normalizeServiceAccount(raw);
      if (!creds) return null;
      // cert() throws on valid JSON with the wrong shape (truncated
      // paste, missing private_key); that used to escape every API
      // route as an HTML 500 instead of the db_error JSON.
      app = getApps().length === 0
        ? initializeApp({ credential: cert(
          // cert() accepts the snake_case JSON shape at runtime;
          // its types only declare the camelCase variant.
          creds as Parameters<typeof cert>[0]
        ) })
        : getApps()[0];
    } catch {
      return null;
    }
  }
  return getFirestore(app);
}

