import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { bad, cleanStr, getProjectSafe, json, rateLimit, similarWords, titleMatchesSimilar, preflight } from "@/lib/public-api";
import { compareSuggestions, isDiscarded, publicSuggestion } from "@/lib/public-rows";

/** Lightweight "similar ideas" lookup for the dedup prompt while typing. */
export async function GET(req: NextRequest) {
  const limited = rateLimit(req, "similar", 120, 60_000);
  if (limited) return limited;
  const key = req.nextUrl.searchParams.get("key");
  const q = cleanStr(req.nextUrl.searchParams.get("q"), 140);
  const lookup = await getProjectSafe(key);
  if ("error" in lookup) return lookup.error;
  const project = lookup.project;
  if (!project) return bad("unknown_project", 404);
  const words = similarWords(q);
  if (words.length === 0) return json({ similar: [] });

  const db = adminDb();
  if (!db) return bad("db_error", 500);
  const snap = await db
    .collection("suggestions")
    .where("project_id", "==", project.id)
    .limit(200)
    .get()
    .catch(() => null);
  if (!snap) return bad("db_error", 500);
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

export function OPTIONS() {
  return preflight();
}
