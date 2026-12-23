import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { normalizeProject } from "@/lib/project";
import type { Project } from "@/lib/types";
import { checkRateLimit, clientIp, type RateBuckets } from "@/lib/public-api-helpers";

export { cleanStr, contentLengthExceeds, graphemeLength, isJsonContentType, isRecord, isValidEmail, isValidDocId, isValidVoterId, looksSpam, parseVoteAction, similarWords, titleMatchesSimilar } from "@/lib/public-api-helpers";

export function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, { status, headers });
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
const KEY_RE = /^pk_[0-9a-f]{16,64}$/;

export async function getProject(key: unknown): Promise<Project | null> {
  if (typeof key !== "string" || !KEY_RE.test(key)) return null;
  const db = adminDb();
  if (!db) return null;
  const snap = await db
    .collection("projects")
    .where("public_key", "==", key)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return normalizeProject(doc.id, doc.data());
}
