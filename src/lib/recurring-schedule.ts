/**
 * The calendar of a recurring invoice, with no database in it, so the browser
 * can preview what the server will do and the tests can pin it down.
 *
 * Every date is a calendar day held as a Date at midnight UTC, which is how
 * Prisma returns a `@db.Date` column. Never mix in local time: in Algeria
 * (UTC+1) a local midnight is the previous day in UTC.
 */

export const RECURRING_FREQUENCIES = ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export const RECURRING_STATUSES = ["ACTIVE", "PAUSED", "ENDED"] as const;
export type RecurringStatus = (typeof RECURRING_STATUSES)[number];

/** Generous, but bounded: a typo of "every 120 months" should not pass. */
export const MAX_RECURRING_INTERVAL = 36;

export function isRecurringFrequency(value: unknown): value is RecurringFrequency {
  return typeof value === "string" && (RECURRING_FREQUENCIES as readonly string[]).includes(value);
}

/** The calendar day of a date or an ISO string, at midnight UTC. */
export function utcDay(value: Date | string): Date {
  if (typeof value === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    value = new Date(value);
  }
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

/** Today as a calendar day in UTC. */
export function utcToday(now: Date = new Date()): Date {
  return utcDay(now);
}

/** "YYYY-MM-DD", the form date inputs and the API speak. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/**
 * Add whole months, keeping the day of the month where the month has it and
 * falling back to its last day where it does not (31 January + 1 month is
 * 28 or 29 February).
 */
export function addMonthsClamped(date: Date, months: number): Date {
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(date.getUTCDate(), lastDay)));
}

/**
 * The date of occurrence `k` of a rhythm anchored on `anchor` (k = 0 is the
 * anchor itself). Computed from the anchor every time, never from the previous
 * occurrence, so a clamped month does not shift every later one.
 */
export function occurrenceDate(
  anchor: Date,
  frequency: RecurringFrequency,
  interval: number,
  k: number
): Date {
  const step = Math.max(1, Math.trunc(interval)) * k;
  switch (frequency) {
    case "WEEKLY":
      return addDays(anchor, 7 * step);
    case "MONTHLY":
      return addMonthsClamped(anchor, step);
    case "QUARTERLY":
      return addMonthsClamped(anchor, 3 * step);
    case "YEARLY":
      return addMonthsClamped(anchor, 12 * step);
  }
}

export interface ScheduleState {
  frequency: RecurringFrequency;
  interval: number;
  /** The date of occurrence number `anchorCount`. */
  anchorDate: Date;
  anchorCount: number;
  /** Invoices the schedule has produced so far. */
  generatedCount: number;
  endDate: Date | null;
  /** How many invoices the schedule produces in all; null for no limit. */
  maxOccurrences: number | null;
}

/**
 * When the next invoice is due, or null when the series is over: the limit
 * on the number of invoices is reached, or the next date falls after the end.
 */
export function nextRunDate(state: ScheduleState): Date | null {
  if (state.maxOccurrences != null && state.generatedCount >= state.maxOccurrences) return null;
  const date = occurrenceDate(
    state.anchorDate,
    state.frequency,
    state.interval,
    state.generatedCount - state.anchorCount
  );
  if (state.endDate && date.getTime() > state.endDate.getTime()) return null;
  return date;
}

/**
 * Realign a paused series on the first occurrence that is not in the past.
 *
 * A pause means no invoice for the time it lasted: resuming must not produce
 * the backlog all at once. The anchor stays where it is (so the day of the
 * month is kept), and `anchorCount` moves back to skip the missed occurrences
 * without counting them as produced.
 */
export function skipMissedOccurrences(state: ScheduleState, today: Date): Pick<ScheduleState, "anchorCount"> {
  let k = state.generatedCount - state.anchorCount;
  // Bounded: weekly over 20 years is about a thousand steps.
  for (let guard = 0; guard < 5000; guard++) {
    const date = occurrenceDate(state.anchorDate, state.frequency, state.interval, k);
    if (date.getTime() >= today.getTime()) break;
    k++;
  }
  return { anchorCount: state.generatedCount - k };
}

/**
 * The due date of a new invoice: as many days after its issue date as the
 * model invoice had, so "payable in 30 days" stays 30 days.
 */
export function dueDateFor(modelIssue: Date, modelDue: Date, issue: Date): Date {
  const days = Math.max(0, Math.round((utcDay(modelDue).getTime() - utcDay(modelIssue).getTime()) / 86_400_000));
  return addDays(utcDay(issue), days);
}

/** The date proposed for the next invoice of a series starting from `issueDate`. */
export function suggestedNextDate(
  issueDate: Date,
  frequency: RecurringFrequency,
  interval: number,
  today: Date
): Date {
  const next = occurrenceDate(utcDay(issueDate), frequency, interval, 1);
  return next.getTime() < today.getTime() ? today : next;
}
