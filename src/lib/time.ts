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
  if (typeof v === "string") {
    // Stored strings are untrusted too: a garbage value used to pass
    // through and sort ahead of real dates, and an offset form
    // ("+05:30") sorts lexicographically, not chronologically.
    // Canonicalise to UTC ISO, or "" when unparseable.
    const trimmed = v.trim();
    if (!trimmed) return "";
    // JS Date rolls impossible dates over (2026-02-30 -> Mar 2), so
    // a hand-edited published_at silently moved to another day.
    // Reject ISO-shaped strings whose calendar day does not exist.
    const isoDay = /^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/.exec(trimmed);
    if (isoDay && !isRealCalendarDay(+isoDay[1], +isoDay[2], +isoDay[3])) {
      return "";
    }
    // Same rollover via the slash/dot shapes the Date parser also
    // accepts ("2026/02/30", "02/30/2026" both became Mar 2).
    const ymd = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?=$|[T ])/.exec(trimmed);
    if (ymd && !isRealCalendarDay(+ymd[1], +ymd[2], +ymd[3])) return "";
    const mdy = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?=$|[T ])/.exec(trimmed);
    if (mdy && !isRealCalendarDay(+mdy[3], +mdy[1], +mdy[2])) return "";
    return validISO(new Date(trimmed));
  }
  if (v instanceof Date) return validISO(v);
  const t = v as {
    toDate?: () => Date;
    seconds?: number;
    nanoseconds?: number;
    // The Admin SDK's JSON serialisation of a Timestamp.
    _seconds?: number;
    _nanoseconds?: number;
  };
  if (typeof t.toDate === "function") {
    try {
      return validISO(t.toDate());
    } catch {
      return "";
    }
  }
  // Hand-edited / JSON-round-tripped timestamps can carry the
  // numbers as strings; accept those instead of dropping the date.
  const num = (v: unknown): number | undefined =>
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined;
  const seconds = num(t.seconds) ?? num(t._seconds);
  const nanoseconds = num(t.nanoseconds) ?? num(t._nanoseconds);
  if (typeof seconds === "number" && Number.isFinite(seconds)) {
    // Clamp nanoseconds to the valid Firestore range: an out-of-range
    // hand-edited value silently shifted the instant by seconds.
    const nanos =
      typeof nanoseconds === "number" && Number.isFinite(nanoseconds)
        ? Math.floor(Math.min(999_999_999, Math.max(0, nanoseconds)) / 1e6)
        : 0;
    return validISO(new Date(seconds * 1000 + nanos));
  }
  return "";
}

function validISO(d: Date): string {
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

/** Oldest first, with missing/invalid dates ("") always last. */
export function compareISOAsc(a: string, b: string): number {
  if (a === b) return 0;
  if (a === "") return 1;
  if (b === "") return -1;
  return a.localeCompare(b);
}

/** Date label; "" for missing/invalid instead of "Invalid Date". */
export function formatDateLabel(iso: string, locale?: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    // Malformed locale tag: toLocaleDateString throws RangeError,
    // which crashed the whole list over one label.
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
}

/** Date-time label; "" for missing/invalid instead of "Invalid Date". */
export function formatDateTimeLabel(iso: string, locale?: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString(locale);
  } catch {
    return d.toLocaleString(undefined);
  }
}

function isRealCalendarDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}
