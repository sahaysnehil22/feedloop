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

export function adminDb(): Firestore | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || "";
  if (!raw) return null;
  if (!app) {
    try {
      const creds = JSON.parse(raw) as Parameters<typeof cert>[0];
      // cert() throws on valid JSON with the wrong shape (truncated
      // paste, missing private_key); that used to escape every API
      // route as an HTML 500 instead of the db_error JSON.
      app = getApps().length === 0
        ? initializeApp({ credential: cert(creds) })
        : getApps()[0];
    } catch {
      return null;
    }
  }
  return getFirestore(app);
}

