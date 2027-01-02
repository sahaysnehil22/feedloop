import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDateLabel, formatDateTimeLabel, toISO } from "../src/lib/time.ts";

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

test("toISO rejects impossible calendar dates instead of rolling over", () => {
  // JS Date rolls 2026-02-30 over to Mar 2, so a hand-edited or
  // imported published_at silently moved to a different day (and
  // could cross the future/published boundary).
  assert.equal(toISO("2026-02-30"), "");
  assert.equal(toISO("2026-02-29"), ""); // 2026 is not a leap year
  assert.equal(toISO("2026-04-31T10:00:00Z"), "");
  assert.equal(toISO("2024-02-29"), "2024-02-29T00:00:00.000Z"); // leap year
  assert.equal(toISO("2026-01-31"), "2026-01-31T00:00:00.000Z");
});

test("date labels survive an invalid locale instead of throwing", () => {
  // toLocaleDateString throws RangeError on a malformed locale tag;
  // one bad stored/configured locale crashed the dashboard list.
  assert.notEqual(formatDateLabel("2026-01-15T00:00:00Z", "not a locale!!"), "");
  assert.notEqual(
    formatDateTimeLabel("2026-01-15T00:00:00Z", "not a locale!!"),
    ""
  );
  assert.equal(formatDateLabel("garbage", "en"), "");
});

test("toISO rejects impossible slash/dot dates instead of rolling over", () => {
  // The calendar-day guard only matched ISO dashes; a hand-edited
  // "2026/02/30" still rolled to Mar 2 via the Date parser.
  assert.equal(toISO("2026/02/30"), "");
  assert.equal(toISO("2026.02.30"), "");
  assert.equal(toISO("02/30/2026"), "");
  // Real dates in those shapes still canonicalise.
  assert.notEqual(toISO("2026/02/27"), "");
  assert.notEqual(toISO("02/27/2026"), "");
});

test("toISO rejects impossible month-name dates instead of rolling over", () => {
  // The calendar-day guard covered ISO/slash/dot shapes, but the
  // Date parser also accepts month names and rolled "Feb 30, 2026"
  // to Mar 2, silently moving a hand-edited published_at.
  assert.equal(toISO("Feb 30, 2026"), "");
  assert.equal(toISO("30 February 2026"), "");
  assert.equal(toISO("April 31, 2026"), "");
  assert.equal(toISO("2026 Feb 30"), "");
  assert.notEqual(toISO("Feb 27, 2026"), "");
  assert.notEqual(toISO("27 February 2026"), "");
});

test("date labels reject impossible calendar dates instead of rolling over", () => {
  // toISO rejects Feb 30, but the label formatters parsed the raw
  // string themselves, so an unnormalised value rendered as
  // Mar 2 — a different day than the one stored.
  assert.equal(formatDateLabel("2026-02-30T00:00:00.000Z", "en-US"), "");
  assert.equal(formatDateTimeLabel("2026-02-30T00:00:00.000Z", "en-US"), "");
  assert.notEqual(formatDateLabel("2024-02-29T00:00:00.000Z", "en-US"), "");
});

test("toISO rejects expanded-year dates that would sort wrongly", () => {
  // Canonical ISO strings sort chronologically only inside
  // 0000-9999. A hand-edited seconds value past year 9999
  // produced "+010000-01-01...", which lexicographically sorts
  // before "2026-..." and pinned the entry to the wrong end of
  // every list. Firestore timestamps themselves stop at 9999.
  assert.equal(toISO({ seconds: 253402300800 }), ""); // 10000-01-01
  assert.equal(toISO("10000-01-01T00:00:00.000Z"), "");
  assert.equal(toISO({ seconds: -62167219201 }), ""); // before year 0
  assert.equal(toISO({ seconds: 253402300799 }), "9999-12-31T23:59:59.000Z");
});
