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
