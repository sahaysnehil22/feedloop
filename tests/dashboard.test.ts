import { test } from "node:test";
import assert from "node:assert/strict";
import { compareProjects } from "../src/lib/dashboard.ts";
import type { Project } from "../src/lib/types.ts";

function proj(id: string, created_at: string): Project {
  return {
    id,
    name: id,
    public_key: "",
    accent_color: "#111111",
    widget_position: "bottom-right",
    theme: "light",
    language: "en",
    hide_badge: false,
    created_at,
  };
}

test("compareProjects is newest first, undated last, id breaks ties", () => {
  // The dashboard sorted on created_at alone, so equal or missing
  // dates kept whatever order Firestore returned and the list
  // reshuffled between reloads.
  const list = [
    proj("b", "2026-01-01T00:00:00.000Z"),
    proj("z", ""),
    proj("a", "2026-01-01T00:00:00.000Z"),
    proj("c", "2026-06-01T00:00:00.000Z"),
    proj("y", ""),
  ];
  assert.deepEqual(
    [...list].sort(compareProjects).map((p) => p.id),
    ["c", "a", "b", "y", "z"]
  );
});
