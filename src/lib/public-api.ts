import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { normalizeProject } from "@/lib/project";
import type { Project } from "@/lib/types";
import { checkRateLimit, clientIp, normalizePublicKey, PUBLIC_API_CORS_HEADERS, type RateBuckets } from "@/lib/public-api-helpers";

export { cleanId, cleanStr, cleanTitle, contentLengthExceeds, graphemeLength, isHoneypotTripped, isJsonContentType, isRecord, isValidEmail, isValidDocId, isValidVoterId, looksSpam, normalizeEmail, parseOptionalEmail, parseVoteAction, readJsonBody, similarWords, titleMatchesSimilar, voteDocId } from "@/lib/public-api-helpers";

export function json(data: unknown, status = 200, headers?: Record<string, string>) {
  // Board/config/changelog state must never come from a shared or
  // heuristic cache: a just-submitted suggestion or a config change
  // could stay invisible behind a cached GET. The loader keeps its
  // own short-lived localStorage cache for config.
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...PUBLIC_API_CORS_HEADERS, ...headers },
  });
}

/** CORS preflight for cross-origin public API callers. */
export function preflight() {
  return new NextResponse(null, { status: 204, headers: PUBLIC_API_CORS_HEADERS });
}

export function bad(message: string, status = 400, headers?: Record<string, string>) {
  return json({ error: message }, status, headers);
}

/* ---------- simple in-memory rate limiting (per server instance) ---------- */
const buckets: RateBuckets = new Map();

/**
 * Null when the request may proceed, otherwise the 429 response.
 * The response carries Retry-After (seconds until this caller's
 * window resets) so well-behaved clients back off instead of
 * hammering a full window.
 */
export function rateLimit(
  req: NextRequest,
  name: string,
  max: number,
  windowMs: number
): NextResponse | null {
  const fromHeaders = clientIp(
    req.headers.get("x-forwarded-for"),
    req.headers.get("x-real-ip")
  );
  const ip =
    fromHeaders !== "unknown"
      ? fromHeaders
      : (req as unknown as { ip?: string }).ip || "unknown";
  const result = checkRateLimit(buckets, `${name}:${ip}`, max, windowMs);
  if (result.allowed) return null;
  return bad("rate_limited", 429, {
    "Retry-After": String(result.retryAfterSeconds),
  });
}

/* ---------- project lookup by public key ---------- */

/**
 * Project for a public key, or null when the key is malformed or
 * unknown. Throws when the database itself is unavailable: returning
 * null there made every route answer 404 unknown_project for a
 * server misconfiguration, sending owners hunting for a key typo.
 * Callers catch and answer 500 db_error.
 */
export async function getProject(key: unknown): Promise<Project | null> {
  const publicKey = normalizePublicKey(key);
  if (!publicKey) return null;
  const db = adminDb();
  if (!db) throw new Error("db_unavailable");
  const snap = await db
    .collection("projects")
    .where("public_key", "==", publicKey)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return normalizeProject(doc.id, doc.data());
}

/** getProject with database failures mapped to the db_error response. */
export async function getProjectSafe(
  key: unknown
): Promise<{ project: Project | null } | { error: NextResponse }> {
  try {
    return { project: await getProject(key) };
  } catch {
    return { error: bad("db_error", 500) };
  }
}
