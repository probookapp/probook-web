import { describe, it, expect } from "vitest";
import {
  addMonthsClamped,
  dueDateFor,
  isoDay,
  nextRunDate,
  occurrenceDate,
  skipMissedOccurrences,
  suggestedNextDate,
  utcDay,
  type ScheduleState,
} from "../recurring-schedule";

const d = (iso: string) => utcDay(iso);
const iso = (date: Date | null) => (date ? isoDay(date) : null);

const base: ScheduleState = {
  frequency: "MONTHLY",
  interval: 1,
  anchorDate: d("2027-01-31"),
  anchorCount: 0,
  generatedCount: 0,
  endDate: null,
  maxOccurrences: null,
};

describe("utcDay", () => {
  it("reads an ISO day as that calendar day, whatever the local time zone", () => {
    expect(isoDay(utcDay("2027-03-01"))).toBe("2027-03-01");
    expect(isoDay(utcDay("2027-03-01T23:30:00.000Z"))).toBe("2027-03-01");
  });
});

describe("addMonthsClamped", () => {
  it("falls back to the last day of a shorter month", () => {
    expect(iso(addMonthsClamped(d("2027-01-31"), 1))).toBe("2027-02-28");
    expect(iso(addMonthsClamped(d("2028-01-31"), 1))).toBe("2028-02-29");
    expect(iso(addMonthsClamped(d("2027-03-31"), 1))).toBe("2027-04-30");
  });

  it("crosses the year", () => {
    expect(iso(addMonthsClamped(d("2027-11-15"), 3))).toBe("2028-02-15");
  });
});

describe("occurrenceDate", () => {
  it("does not let a clamped month drift every later one", () => {
    // Anchored on the 31st: back to the 31st in March, not stuck on the 28th.
    const dates = [0, 1, 2, 3].map((k) => iso(occurrenceDate(d("2027-01-31"), "MONTHLY", 1, k)));
    expect(dates).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("handles each frequency and interval", () => {
    expect(iso(occurrenceDate(d("2027-01-04"), "WEEKLY", 2, 3))).toBe("2027-02-15");
    expect(iso(occurrenceDate(d("2027-01-15"), "QUARTERLY", 1, 2))).toBe("2027-07-15");
    expect(iso(occurrenceDate(d("2028-02-29"), "YEARLY", 1, 1))).toBe("2029-02-28");
    expect(iso(occurrenceDate(d("2027-01-15"), "MONTHLY", 2, 3))).toBe("2027-07-15");
  });
});

describe("nextRunDate", () => {
  it("follows the count of invoices produced", () => {
    expect(iso(nextRunDate(base))).toBe("2027-01-31");
    expect(iso(nextRunDate({ ...base, generatedCount: 1 }))).toBe("2027-02-28");
  });

  it("ends once the limit is reached", () => {
    expect(nextRunDate({ ...base, maxOccurrences: 2, generatedCount: 1 })).not.toBeNull();
    expect(nextRunDate({ ...base, maxOccurrences: 2, generatedCount: 2 })).toBeNull();
  });

  it("ends when the next date falls after the end date, but not on it", () => {
    expect(iso(nextRunDate({ ...base, generatedCount: 1, endDate: d("2027-02-28") }))).toBe("2027-02-28");
    expect(nextRunDate({ ...base, generatedCount: 2, endDate: d("2027-02-28") })).toBeNull();
  });

  it("counts from a moved anchor after the rhythm was edited", () => {
    // Three invoices produced, then re-anchored on 10 June, weekly.
    const edited = { ...base, frequency: "WEEKLY" as const, anchorDate: d("2027-06-10"), anchorCount: 3, generatedCount: 3 };
    expect(iso(nextRunDate(edited))).toBe("2027-06-10");
    expect(iso(nextRunDate({ ...edited, generatedCount: 4 }))).toBe("2027-06-17");
  });
});

describe("skipMissedOccurrences", () => {
  it("lands on the first date that is not in the past, keeping the day of the month", () => {
    const paused = { ...base, generatedCount: 1 }; // next was 28 February
    const realigned = { ...paused, ...skipMissedOccurrences(paused, d("2027-05-10")) };
    expect(iso(nextRunDate(realigned))).toBe("2027-05-31");
    // Skipped occurrences are not counted as produced.
    expect(realigned.generatedCount).toBe(1);
  });

  it("keeps a date that is today", () => {
    const paused = { ...base, generatedCount: 1 };
    const realigned = { ...paused, ...skipMissedOccurrences(paused, d("2027-02-28")) };
    expect(iso(nextRunDate(realigned))).toBe("2027-02-28");
  });

  it("keeps the limit counting real invoices only", () => {
    const paused = { ...base, generatedCount: 1, maxOccurrences: 2 };
    const realigned = { ...paused, ...skipMissedOccurrences(paused, d("2027-06-01")) };
    expect(iso(nextRunDate(realigned))).toBe("2027-06-30");
    expect(nextRunDate({ ...realigned, generatedCount: 2 })).toBeNull();
  });
});

describe("dueDateFor", () => {
  it("keeps the model's payment terms", () => {
    expect(iso(dueDateFor(d("2027-01-10"), d("2027-02-09"), d("2027-03-10")))).toBe("2027-04-09");
  });

  it("never puts the due date before the issue date", () => {
    expect(iso(dueDateFor(d("2027-01-10"), d("2027-01-05"), d("2027-03-10")))).toBe("2027-03-10");
  });
});

describe("suggestedNextDate", () => {
  it("proposes one period after the invoice", () => {
    expect(iso(suggestedNextDate(d("2027-01-15"), "MONTHLY", 1, d("2027-01-20")))).toBe("2027-02-15");
  });

  it("never proposes a date in the past", () => {
    expect(iso(suggestedNextDate(d("2026-01-15"), "MONTHLY", 1, d("2027-01-20")))).toBe("2027-01-20");
  });
});
