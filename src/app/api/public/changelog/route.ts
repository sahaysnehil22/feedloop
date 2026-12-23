import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { compareChangelog, isPublished, publicChangelogEntry } from "@/lib/public-rows";
import { bad, getProject, json, rateLimit } from "@/lib/public-api";

export async function GET(req: NextRequest) {
  const limited = rateLimit(req, "changelog", 120, 60_000);
  if (limited) return limited;
  const key = req.nextUrl.searchParams.get("key");
  const project = await getProject(key);
  if (!project) return bad("unknown_project", 404);

  const db = adminDb();
  if (!db) return bad("db_error", 500);
  const snap = await db
    .collection("changelog_entries")
    .where("project_id", "==", project.id)
    .limit(50)
    .get();
  const entries = snap.docs
    .map((d) => publicChangelogEntry(d.id, d.data()))
    .filter((e) => e.title.trim() !== "" && isPublished(e))
    .sort(compareChangelog);
  return json({ entries });
}
