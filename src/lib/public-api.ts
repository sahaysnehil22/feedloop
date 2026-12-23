import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { normalizeProject } from "@/lib/project";
import type { Project } from "@/lib/types";
import { rateLimitBucket, type RateBuckets } from "@/lib/public-api-helpers";

export { cleanStr, contentLengthExceeds, graphemeLength, isJsonContentType, isRecord, isValidEmail, isValidDocId, isValidVoterId, looksSpam, parseVoteAction, similarWords, titleMatchesSimilar } from "@/lib/public-api-helpers";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function bad(message: string, status = 400) {
  return json({ error: message }, status);
}

/* ---------- simple in-memory rate limiting (per server instance) ---------- */
const buckets: RateBuckets = new Map();

export function rateLimit(req: NextRequest, name: string, max: number, windowMs: number): boolean {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    (req as unknown as { ip?: string }).ip ||
    "unknown";
  return rateLimitBucket(buckets, `${name}:${ip}`, max, windowMs);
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
