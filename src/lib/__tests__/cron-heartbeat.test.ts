import { describe, expect, it } from "vitest";
import { CRON_SCHEDULES, DAILY_ALLOWANCE_MS, isDaily, jobName, lateJobs } from "../cron-heartbeat";

const HOUR = 60 * 60 * 1000;
const now = new Date("2026-12-05T12:00:00Z");
const schedules = [
  { path: "/api/cron/reminders", schedule: "0 8 * * *" },
  { path: "/api/cron/cleanup", schedule: "0 3 * * *" },
];

describe("lateJobs", () => {
  it("reports a job that has not succeeded for longer than a day and its margin", () => {
    const rows = [
      { job: "reminders", lastSucceededAt: new Date(now.getTime() - 25 * HOUR) },
      { job: "cleanup", lastSucceededAt: new Date(now.getTime() - DAILY_ALLOWANCE_MS - 1) },
    ];
    expect(lateJobs(rows, schedules, now)).toEqual(["cleanup"]);
  });

  it("reports a job that has only ever failed, but not one with no row yet", () => {
    expect(lateJobs([{ job: "reminders", lastSucceededAt: null }], schedules, now)).toEqual(["reminders"]);
  });
});

describe("the schedules in vercel.json", () => {
  it("are all daily, the only rhythm the health check knows how to judge", () => {
    // A weekly or hourly job needs its own allowance in lib/cron-heartbeat.ts
    // before it is added, or it would never be reported (or always be).
    expect(CRON_SCHEDULES.length).toBeGreaterThan(0);
    for (const { schedule } of CRON_SCHEDULES) expect(isDaily(schedule), schedule).toBe(true);
  });

  it("each have a route", async () => {
    const { existsSync } = await import("fs");
    for (const { path } of CRON_SCHEDULES) {
      expect(existsSync(`src/app/api/cron/${jobName(path)}/route.ts`), path).toBe(true);
    }
  });
});
