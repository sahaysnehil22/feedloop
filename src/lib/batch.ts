/**
 * Firestore writeBatch accepts at most 500 writes; committing more
 * rejects the whole batch. Project deletion put every suggestion
 * and changelog entry in one batch, so a project past ~500 docs
 * could not be deleted at all. Pure and Firebase-free for tests.
 */
export const FIRESTORE_BATCH_LIMIT = 500;

/** Firestore `in` queries accept at most 30 values per query. */
export const FIRESTORE_IN_LIMIT = 30;

export function chunked<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError(`chunk size must be a positive integer, got ${size}`);
  }
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
