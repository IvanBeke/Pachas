/**
 * The app's single doorway to the clock and to calendar dates. Everything uses
 * `Temporal` (native on the server, polyfilled in browsers that lack it by
 * `plugins/temporal.client.ts`); the legacy `Date` is not used anywhere.
 *
 * Calendar dates travel as `YYYY-MM-DD` strings and moments as integer epoch
 * milliseconds. Functions that read the clock take it as a parameter so tests
 * can pass a fixed instant and zone instead of faking global time.
 */

/** Epoch milliseconds right now, the form timestamps are stored in. */
export function nowMs(): number {
  return Temporal.Now.instant().epochMilliseconds;
}

/** The calendar date of an instant in the given time zone. */
export function plainDateIn(
  zone: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): Temporal.PlainDate {
  return now.toZonedDateTimeISO(zone).toPlainDate();
}

/** `YYYY-MM-DD` of today in UTC, the server's calendar. */
export function todayUtc(now?: Temporal.Instant): string {
  return plainDateIn("UTC", now).toString();
}

/** `YYYY-MM-DD` of today in the browser's own calendar, so "today" is the user's today. */
export function todayLocal(
  now?: Temporal.Instant,
  zone: string = Temporal.Now.timeZoneId(),
): string {
  return plainDateIn(zone, now).toString();
}

/** The date a canonical `YYYY-MM-DD` string names, or null when it isn't a real date in exactly that form. */
export function parseIsoDate(value: string): Temporal.PlainDate | null {
  try {
    const date = Temporal.PlainDate.from(value, { overflow: "reject" });
    return date.toString() === value ? date : null;
  } catch {
    return null;
  }
}
