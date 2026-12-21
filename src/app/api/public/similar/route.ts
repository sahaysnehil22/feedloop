import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { bad, cleanStr, getProject, json, rateLimit, similarWords, titleMatchesSimilar } from "@/lib/public-api";
import { compareSuggestions, isDiscarded, publicSuggestion } from "@/lib/public-rows";

/** Lightweight "similar ideas" lookup for the dedup prompt while typing. */
export async function GET(req: NextRequest) {
  if (!rateLimit(req, "similar", 120, 60_000)) return bad("rate_limited", 429);
  const key = req.nextUrl.searchParams.get("key");
  const q = cleanStr(req.nextUrl.searchParams.get("q"), 140);
  const project = await getProject(key);
  if (!project) return bad("unknown_project", 404);
  if (q.length < 3) return json({ similar: [] });

  const words = similarWords(q);
  if (words.length === 0) return json({ similar: [] });

  const db = adminDb();
  if (!db) return bad("db_error", 500);
  const snap = await db
    .collection("suggestions")
    .where("project_id", "==", project.id)
    .limit(200)
    .get();
  const similar = snap.docs
    .filter((d) => !isDiscarded(d.data()))
    .map((d) => publicSuggestion(d.id, d.data()))
    .filter((s) => titleMatchesSimilar(s.title, words))
    // Same deterministic order as the board (votes, then newest,
    // then id): vote-only sorting left ties in Firestore return
    // order, so the top-3 dedup prompt changed between calls.
    .sort(compareSuggestions)
    .slice(0, 3)
    .map((s) => ({ id: s.id, title: s.title, votes: s.votes }));
  return json({ similar });
}
