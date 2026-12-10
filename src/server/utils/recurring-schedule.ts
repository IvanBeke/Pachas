import type { Recurrence } from "./recurring-input";

/** Upper bound on occurrences created per template per run (catch-up cap). */
const MAX_OCCURRENCES_PER_RUN = 400;

/**
 * The `n`th occurrence (0-based) of a schedule starting on `start`. Monthly
 * and yearly schedules keep the start day and clamp to the month's end, so a
 * schedule starting on the 31st falls on Feb 28/29, then Mar 31 again.
 */
export function occurrenceDate(
  start: string,
  recurrence: Recurrence,
  n: number,
): string {
  const s = Temporal.PlainDate.from(start);
  const unit = { week: "weeks", month: "months", year: "years" } as const;
  return s.add({ [unit[recurrence]]: n }).toString();
}

/**
 * Occurrence dates that are due: after `after` (exclusive, or from the start
 * when null), on or before `today`, and within the optional end date.
 */
export function dueOccurrences(
  template: {
    startDate: string;
    endDate: string | null;
    recurrence: Recurrence;
    generatedThrough: string | null;
  },
  today: string,
  limit = MAX_OCCURRENCES_PER_RUN,
): string[] {
  const last = template.endDate && template.endDate < today ? template.endDate : today;
  const out: string[] = [];
  for (let n = 0; out.length < limit; n++) {
    const date = occurrenceDate(template.startDate, template.recurrence, n);
    if (date > last) break;
    if (template.generatedThrough && date <= template.generatedThrough) continue;
    out.push(date);
  }
  return out;
}
