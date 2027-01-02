import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { compareSuggestions, isDiscarded, publicSuggestion } from "@/lib/public-rows";
import { bad, cleanStr, cleanTitle, contentLengthExceeds, getProjectSafe, graphemeLength, isJsonContentType, isRecord, isHoneypotTripped, json, looksSpam, parseOptionalEmail, rateLimit, readJsonBody, preflight } from "@/lib/public-api";

export async function GET(req: NextRequest) {
  const limited = rateLimit(req, "sugg_read", 120, 60_000);
  if (limited) return limited;
  const key = req.nextUrl.searchParams.get("key");
  const lookup = await getProjectSafe(key);
  if ("error" in lookup) return lookup.error;
  const project = lookup.project;
  if (!project) return bad("unknown_project", 404);

  const db = adminDb();
  if (!db) return bad("db_error", 500);
  const snap = await db
    .collection("suggestions")
    .where("project_id", "==", project.id)
    .limit(200)
    .get()
    .catch(() => null);
  if (!snap) return bad("db_error", 500);
  const list = snap.docs
    .filter((d) => !isDiscarded(d.data()))
    .map((d) => publicSuggestion(d.id, d.data()))
    // A hand-edited doc with a missing/blank title rendered as an
    // empty card on the board; the dashboard still shows it so the
    // owner can fix or delete it.
    .filter((s) => s.title.trim() !== "")
    .sort(compareSuggestions);
  return json({ suggestions: list });
}

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, "sugg_write", 10, 60_000);
  if (limited) return limited;
  if (!isJsonContentType(req.headers.get("content-type"))) return bad("bad_content_type", 415);
  if (contentLengthExceeds(req.headers.get("content-length"))) return bad("body_too_large", 413);
  // Cap the streamed bytes too: a chunked body declares no
  // Content-Length for the header check above to catch.
  const bodyResult = await readJsonBody(req.body);
  if (!bodyResult.ok) {
    return bad(bodyResult.error, bodyResult.error === "body_too_large" ? 413 : 400);
  }
  const parsed: unknown = bodyResult.value;
  // Valid JSON is not necessarily an object: `null`, `[]` or `"x"`
  // would throw on the first property access below.
  if (!isRecord(parsed)) return bad("bad_json");
  const body = parsed;

  // Honeypot: bots fill it, humans never see it. Answer with a plain
  // success shape: the old { trapped: true } told the bot exactly
  // which field gave it away, so it could retry without it.
  if (isHoneypotTripped(body.company_website)) {
    return json({ ok: true });
  }

  const lookup = await getProjectSafe(body.key);
  if ("error" in lookup) return lookup.error;
  const project = lookup.project;
  if (!project) return bad("unknown_project", 404);

  const title = cleanTitle(body.title, 140);
  const description = cleanStr(body.description, 2000);
  // Never truncate an email into a different address, and never
  // silently drop a present-but-malformed one: validate the
  // full value or reject it.
  const parsedEmail = parseOptionalEmail(body.email);
  if (!parsedEmail.ok) return bad("bad_email");
  const email = parsedEmail.email;
  if (graphemeLength(title) < 3) return bad("title_too_short");
  if (looksSpam(title + " " + description)) return bad("spam_detected");

  const db = adminDb();
  if (!db) return bad("db_error", 500);
  const now = new Date();
  const ref = await db
    .collection("suggestions")
    .add({
      project_id: project.id,
      title,
      description,
      voter_email: email || null,
      status: "open",
      votes: 0,
      created_at: now,
    })
    .catch(() => null);
  if (!ref) return bad("db_error", 500);
  return json(
    {
      ok: true,
      suggestion: {
        id: ref.id,
        title,
        description,
        status: "open",
        votes: 0,
        created_at: now.toISOString(),
      },
    },
    201
  );
}

export function OPTIONS() {
  return preflight();
}
