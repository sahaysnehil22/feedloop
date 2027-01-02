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
  // Env pastes arrive with a BOM (Windows editors), surrounding
  // single quotes (shell exports), or as a JSON string containing
  // the JSON (double-encoded by some env UIs). Each made a
  // correctly-set var answer db_error.
  let text = raw.trim().replace(/^\ufeff/, "").trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    text = text.slice(1, -1).trim();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const creds = parsed as Record<string, unknown>;
  // cert()'s types declare camelCase and some env tools emit it;
  // accept either spelling for each field.
  const rawProjectId = creds.project_id ?? creds.projectId;
  const rawClientEmail = creds.client_email ?? creds.clientEmail;
  const rawPrivateKey = creds.private_key ?? creds.privateKey;
  if (
    typeof rawProjectId !== "string" ||
    typeof rawClientEmail !== "string" ||
    typeof rawPrivateKey !== "string"
  ) {
    return null;
  }
  const projectId = rawProjectId.trim();
  const clientEmail = rawClientEmail.trim();
  const privateKey = rawPrivateKey.trim();
  // Blank fields passed the shape check and failed inside cert()
  // with the same opaque db_error as a missing var.
  if (!projectId || !clientEmail || !privateKey) return null;
  // Escaped CRLF too: a Windows-generated key escaped as \r\n
  // kept a literal backslash-r before every repaired newline.
  const repairedKey = privateKey.replace(/\\r\\n|\\n|\\r/g, "\n");
  return {
    ...creds,
    project_id: projectId,
    client_email: clientEmail,
    private_key: repairedKey,
    // cert() copies the camelCase spelling first when both are
    // present, so canonicalise those too: a camelCase input left
    // its original escaped privateKey in the object, shadowing
    // the repaired private_key above.
    projectId,
    clientEmail,
    privateKey: repairedKey,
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

