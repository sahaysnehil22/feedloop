import { test } from "node:test";
import assert from "node:assert/strict";
import { toISO } from "../src/lib/time.ts";

test("toISO converts Dates, strings and Firestore-like timestamps", () => {
  assert.equal(toISO(new Date("2026-12-18T00:00:00.000Z")), "2026-12-18T00:00:00.000Z");
  assert.equal(toISO("2026-12-18T00:00:00.000Z"), "2026-12-18T00:00:00.000Z");
  assert.equal(
    toISO({ toDate: () => new Date("2026-12-18T00:00:00.000Z") }),
    "2026-12-18T00:00:00.000Z"
  );
  assert.equal(toISO({ seconds: 0 }), "1970-01-01T00:00:00.000Z");
  assert.equal(toISO({ seconds: 1, nanoseconds: 500_000_000 }), "1970-01-01T00:00:01.500Z");
});

test("toISO returns empty string instead of throwing on malformed values", () => {
  assert.equal(toISO(null), "");
  assert.equal(toISO(undefined), "");
  assert.equal(toISO(new Date(NaN)), "");
  assert.equal(toISO({ seconds: NaN }), "");
  assert.equal(toISO({ seconds: Infinity }), "");
  assert.equal(toISO({ toDate: () => new Date(NaN) }), "");
  assert.equal(
    toISO({
      toDate: () => {
        throw new Error("bad timestamp");
      },
    }),
    ""
  );
  assert.equal(toISO(42), "");
  assert.equal(toISO({}), "");
});

test("toISO validates and canonicalises stored date strings", () => {
  // A hand-edited garbage string used to pass through and sort ahead
  // of every real date ("not-a-date" > "2026-..." lexicographically).
  assert.equal(toISO("not-a-date"), "");
  assert.equal(toISO(""), "");
  assert.equal(toISO("   "), "");
  // Offset forms canonicalise to UTC so lexicographic sort is chronological.
  assert.equal(toISO("2026-01-01T05:30:00+05:30"), "2026-01-01T00:00:00.000Z");
  assert.equal(toISO("2026-01-01"), "2026-01-01T00:00:00.000Z");
});

test("toISO accepts Admin SDK JSON timestamps and clamps nanoseconds", () => {
  assert.equal(
    toISO({ _seconds: 1, _nanoseconds: 500_000_000 }),
    "1970-01-01T00:00:01.500Z"
  );
  assert.equal(
    toISO({ seconds: 1, nanoseconds: 2_500_000_000 }),
    "1970-01-01T00:00:01.999Z"
  );
  assert.equal(
    toISO({ seconds: 1, nanoseconds: -500_000_000 }),
    "1970-01-01T00:00:01.000Z"
  );
});

test("date labels never render Invalid Date; invalid sorts last", async () => {
  const { compareISOAsc, formatDateLabel, formatDateTimeLabel } =
    await import("../src/lib/time.ts");
  assert.equal(formatDateLabel(""), "");
  assert.equal(formatDateLabel("garbage"), "");
  assert.equal(formatDateTimeLabel(""), "");
  assert.match(formatDateLabel("2026-12-20T00:00:00.000Z", "en-US"), /2026/);
  const sorted = ["", "2026-01-02T00:00:00.000Z", "2026-01-01T00:00:00.000Z"].sort(compareISOAsc);
  assert.deepEqual(sorted, ["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", ""]);
});

test("toISO accepts numeric-string seconds/nanoseconds", () => {
  assert.equal(
    toISO({ seconds: "1766000000", nanoseconds: "500000000" }),
    toISO({ seconds: 1766000000, nanoseconds: 500000000 })
  );
  assert.equal(toISO({ seconds: "not-a-number" }), "");
  assert.equal(toISO({ seconds: "" }), "");
});
