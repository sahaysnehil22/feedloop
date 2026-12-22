import { test } from "node:test";
import assert from "node:assert/strict";
import { chunked, FIRESTORE_BATCH_LIMIT } from "../src/lib/batch.ts";

test("chunked splits work into Firestore-sized batches", () => {
  // writeBatch rejects more than 500 writes, so deleting a project
  // with 600 suggestions used to fail outright and delete nothing.
  const items = Array.from({ length: 1201 }, (_, i) => i);
  const chunks = chunked(items, FIRESTORE_BATCH_LIMIT);
  assert.deepEqual(chunks.map((c) => c.length), [500, 500, 201]);
  assert.deepEqual(chunks.flat(), items);
  assert.deepEqual(chunked([], 500), []);
  assert.deepEqual(chunked([1, 2], 500), [[1, 2]]);
});

test("chunked rejects a non-positive chunk size", () => {
  assert.throws(() => chunked([1], 0), RangeError);
  assert.throws(() => chunked([1], -5), RangeError);
});

import { FIRESTORE_IN_LIMIT } from "../src/lib/batch.ts";

test("in-query chunking stays under the Firestore limit", () => {
  const ids = Array.from({ length: 95 }, (_, i) => `s${i}`);
  const chunks = chunked(ids, FIRESTORE_IN_LIMIT);
  assert.deepEqual(chunks.map((c) => c.length), [30, 30, 30, 5]);
});
