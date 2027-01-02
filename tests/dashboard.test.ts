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

import { isDeleteConfirmed } from "../src/lib/dashboard.ts";

test("isDeleteConfirmed trims paste padding but stays case-sensitive", () => {
  // A pasted "DELETE " (trailing space) left the button disabled
  // with no hint why; lowercase must still not arm deletion.
  assert.equal(isDeleteConfirmed("DELETE"), true);
  assert.equal(isDeleteConfirmed("  DELETE\n"), true);
  assert.equal(isDeleteConfirmed("delete"), false);
  assert.equal(isDeleteConfirmed("DE LETE"), false);
  assert.equal(isDeleteConfirmed(""), false);
});

import { createLatestWins } from "../src/lib/dashboard.ts";

test("createLatestWins only lets the newest attempt per key apply", () => {
  // Rapid status changes resolved out of order and the older
  // response overwrote the newer choice in local state.
  const seq = createLatestWins();
  const first = seq.begin("s1");
  const second = seq.begin("s1");
  const other = seq.begin("s2");
  assert.equal(seq.isLatest("s1", first), false);
  assert.equal(seq.isLatest("s1", second), true);
  assert.equal(seq.isLatest("s2", other), true);
  assert.equal(seq.isLatest("missing", first), false);
});

import { nextRoadmapStatus } from "../src/lib/dashboard.ts";

test("nextRoadmapStatus stops at both roadmap ends", () => {
  // The move buttons stayed enabled at the ends and silently did
  // nothing, which reads as a broken click.
  assert.equal(nextRoadmapStatus("planned", -1), null);
  assert.equal(nextRoadmapStatus("planned", 1), "in_progress");
  assert.equal(nextRoadmapStatus("in_progress", -1), "planned");
  assert.equal(nextRoadmapStatus("launched", 1), null);
  assert.equal(nextRoadmapStatus("open", 1), null);
});

import { copyText } from "../src/lib/dashboard.ts";

test("copyText prefers async clipboard, falls back when it rejects or is absent", async () => {
  // navigator.clipboard is undefined on insecure origins and
  // rejects without permission; the snippet had no copy path at
  // all, so owners hand-selected a multi-line block.
  const seen: string[] = [];
  assert.equal(await copyText("s", { writeText: async (t) => { seen.push(t); } }), true);
  assert.deepEqual(seen, ["s"]);
  assert.equal(
    await copyText("s", {
      writeText: async () => { throw new Error("denied"); },
      fallbackCopy: (t) => t === "s",
    }),
    true
  );
  assert.equal(await copyText("s", { fallbackCopy: () => false }), false);
  assert.equal(await copyText("s", {}), false);
  assert.equal(
    await copyText("s", { fallbackCopy: () => { throw new Error("no"); } }),
    false
  );
});

import { nextTabIndex } from "../src/lib/dashboard.ts";

test("nextTabIndex wraps arrows and honours Home/End", () => {
  // role=tab without the APG keyboard pattern: arrow keys did
  // nothing and every tab was its own Tab stop.
  assert.equal(nextTabIndex(0, 4, "ArrowRight"), 1);
  assert.equal(nextTabIndex(3, 4, "ArrowRight"), 0);
  assert.equal(nextTabIndex(0, 4, "ArrowLeft"), 3);
  assert.equal(nextTabIndex(2, 4, "Home"), 0);
  assert.equal(nextTabIndex(1, 4, "End"), 3);
  assert.equal(nextTabIndex(1, 4, "Tab"), null);
  assert.equal(nextTabIndex(0, 0, "ArrowRight"), null);
});

test("suggestionsCsv escapes cells and neutralises spreadsheet formulas", () => {
  // Owners export the board to plan in a spreadsheet. Titles are
  // visitor-supplied, so a title starting with "=" must not
  // become a live formula when the CSV is opened, and commas,
  // quotes and newlines must not break the row shape.
  const csv = suggestionsCsv([
    {
      id: "1",
      project_id: "p",
      title: '=HYPERLINK("https://evil.example","click")',
      description: "line one\nline two, with comma",
      status: "open",
      votes: 3,
      created_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "2",
      project_id: "p",
      title: "Dark mode",
      description: "",
      status: "planned",
      votes: 10,
      created_at: "2026-01-02T00:00:00.000Z",
    },
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "title,description,status,votes,created_at");
  assert.match(lines[1], /^"'=HYPERLINK\(""https:\/\/evil\.example"",""click""\)",/);
  assert.match(csv, /"line one\nline two, with comma",open,3,/);
  assert.equal(lines[lines.length - 1], "Dark mode,,planned,10,2026-01-02T00:00:00.000Z");
});
import { suggestionsCsv } from "../src/lib/dashboard.ts";
