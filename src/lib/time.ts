/**
 * Firestore Timestamp (or Date / ISO string) -> ISO string.
 *
 * Shared by the browser client (firebase.ts) and the server Admin SDK
 * wrapper (firebase-admin.ts), which previously carried identical
 * copies. Malformed values return "" instead of throwing: an invalid
 * Date's toISOString() raises RangeError, and one bad document must
 * not 500 a whole list endpoint that sorts by this value.
 */
export function toISO(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (v instanceof Date) return validISO(v);
  const t = v as {
    toDate?: () => Date;
    seconds?: number;
    nanoseconds?: number;
  };
  if (typeof t.toDate === "function") {
    try {
      return validISO(t.toDate());
    } catch {
      return "";
    }
  }
  if (typeof t.seconds === "number" && Number.isFinite(t.seconds)) {
    const nanos =
      typeof t.nanoseconds === "number" && Number.isFinite(t.nanoseconds)
        ? Math.floor(t.nanoseconds / 1e6)
        : 0;
    return validISO(new Date(t.seconds * 1000 + nanos));
  }
  return "";
}

function validISO(d: Date): string {
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}
