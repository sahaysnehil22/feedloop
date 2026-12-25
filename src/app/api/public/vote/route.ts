import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { bad, contentLengthExceeds, getProjectSafe, isJsonContentType, isRecord, isValidDocId, isValidVoterId, json, parseVoteAction, rateLimit, readJsonBody, voteDocId, preflight } from "@/lib/public-api";
import { isDiscarded, nextVoteCount } from "@/lib/public-rows";

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, "vote", 60, 60_000);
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
  if (!isRecord(parsed)) return bad("bad_json");
  const body = parsed;

  const lookup = await getProjectSafe(body.key);
  if ("error" in lookup) return lookup.error;
  const project = lookup.project;
  if (!project) return bad("unknown_project", 404);

  const suggestionId = typeof body.suggestion_id === "string" ? body.suggestion_id : "";
  const voterId = typeof body.voter_id === "string" ? body.voter_id : "";
  const action = parseVoteAction(body.action);
  if (!action) return bad("bad_action");
  if (!isValidDocId(suggestionId)) return bad("bad_suggestion");
  if (!isValidVoterId(voterId)) return bad("bad_voter");
  const voteId = voteDocId(suggestionId, voterId);
  if (!voteId) return bad("bad_suggestion");

  const db = adminDb();
  if (!db) return bad("db_error", 500);

  const suggRef = db.collection("suggestions").doc(suggestionId);
  const voteRef = db.collection("votes").doc(voteId);

  let votes = 0;
  try {
    votes = await db.runTransaction(async (tx) => {
      const suggSnap = await tx.get(suggRef);
      if (!suggSnap.exists) throw new Error("unknown_suggestion");
      const sugg = suggSnap.data()!;
      if (sugg.project_id !== project.id || isDiscarded(sugg)) {
        throw new Error("unknown_suggestion");
      }
      const voteSnap = await tx.get(voteRef);
      const next = nextVoteCount(sugg.votes, action, voteSnap.exists);
      if (action === "up" && !voteSnap.exists) {
        tx.set(voteRef, { suggestion_id: suggestionId, voter_id: voterId, created_at: new Date() });
        tx.update(suggRef, { votes: next });
      } else if (action === "down" && voteSnap.exists) {
        tx.delete(voteRef);
        tx.update(suggRef, { votes: next });
      }
      return next;
    });
  } catch (e) {
    if (e instanceof Error && e.message === "unknown_suggestion") {
      return bad("unknown_suggestion", 404);
    }
    return bad("db_error", 500);
  }

  return json({ ok: true, votes, voted: action === "up" });
}

export function OPTIONS() {
  return preflight();
}
