/**
 * The period a report covers, read the same way by every report.
 *
 * Reports used to each read their dates their own way: some fell back to the
 * current year when a date was missing, others to the whole history, and the
 * till's sales (stamped to the second, in UTC) were cut at midnight UTC — so a
 * sale rung up at 00:30 in Algiers landed on the previous day, and on the
 * previous year on the 1st of January. The same screen then showed figures
 * that could not be reconciled with one another.
 *
 * Here:
 *  - a missing end is today and a missing start the 1st of January of the
 *    end's year, in the business's own time zone;
 *  - calendar dates (invoice, payment, expense dates — stored as @db.Date)
 *    are compared as dates;
 *  - instants (till sales, cash movements) are compared against the business's
 *    local midnight, and read back as a local day.
 */
import { prisma } from "@/lib/db";
import { getFiscalProfile } from "@/lib/fiscal-profiles";
import { PROFILE_TIMEZONES, localDay } from "@/lib/pos-closures";

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportRange {
  /** First day, YYYY-MM-DD, local to the business. */
  from: string;
  /** Last day, included. */
  to: string;
  timeZone: string;
  /** For @db.Date columns: from 00:00 UTC on `from` to the day after `to`. */
  dates: { gte: Date; lt: Date };
  /** For timestamps: from local midnight on `from` to local midnight after `to`. */
  instants: { gte: Date; lt: Date };
  /** The local day an instant belongs to. */
  day: (at: Date) => string;
}

/** Offset of a time zone from UTC at an instant, in milliseconds. */
function zoneOffset(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a local day starts, in a time zone. */
export function localMidnight(day: string, timeZone: string): Date {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`);
  // Twice: the offset at the guess can differ from the one at the answer
  // across a daylight-saving change.
  let guess = utcMidnight - zoneOffset(new Date(utcMidnight), timeZone);
  guess = utcMidnight - zoneOffset(new Date(guess), timeZone);
  return new Date(guess);
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The range from explicit values; pure, so it can be tested without a database. */
export function buildReportRange(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
  timeZone: string,
  now: Date = new Date()
): ReportRange {
  const to = endDate && ISO_DAY.test(endDate) ? endDate : localDay(now, timeZone);
  let from = startDate && ISO_DAY.test(startDate) ? startDate : `${to.slice(0, 4)}-01-01`;
  if (from > to) from = to;
  const after = nextDay(to);
  return {
    from,
    to,
    timeZone,
    dates: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${after}T00:00:00Z`) },
    instants: { gte: localMidnight(from, timeZone), lt: localMidnight(after, timeZone) },
    day: (at: Date) => localDay(at, timeZone),
  };
}

/** The business's time zone, from its fiscal profile. */
export async function tenantTimeZone(tenantId: string): Promise<string> {
  const settings = await prisma.companySettings.findFirst({
    where: { tenantId },
    select: { fiscalProfile: true },
  });
  return PROFILE_TIMEZONES[getFiscalProfile(settings?.fiscalProfile).id];
}

/** The range a report request asks for (?startDate=&endDate=). */
export async function reportRange(tenantId: string, url: string): Promise<ReportRange> {
  const { searchParams } = new URL(url);
  return buildReportRange(searchParams.get("startDate"), searchParams.get("endDate"), await tenantTimeZone(tenantId));
}
