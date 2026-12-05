import vercelConfig from "../../vercel.json";

/**
 * Has every scheduled job run lately? The free way to learn that a job
 * silently stopped: each run records itself in `cron_runs` (lib/cron-monitor),
 * and /api/health answers 503 when one is late, which the uptime monitor
 * already polling it turns into an alert.
 *
 * Pure, so the rule can be tested without a database.
 */

/** "0 5 * * *": once a day, at a fixed minute and hour. */
const DAILY = /^\d{1,2} \d{1,2} \* \* \*$/;

/**
 * A daily job is late after 26 hours without a success: a day, plus the hour
 * within which Vercel may start a run on some plans, plus a margin.
 */
export const DAILY_ALLOWANCE_MS = 26 * 60 * 60 * 1000;

export interface CronSchedule {
  path: string;
  schedule: string;
}

export interface CronRunRow {
  job: string;
  lastSucceededAt: Date | null;
}

export const CRON_SCHEDULES: CronSchedule[] = vercelConfig.crons;

export function jobName(path: string): string {
  return path.replace(/^\/api\/cron\//, "");
}

export function isDaily(schedule: string): boolean {
  return DAILY.test(schedule.trim());
}

/**
 * The jobs that have not succeeded within their allowance. A job with no row
 * yet is not reported: it was scheduled after the last deployment's migration
 * and its first run is still to come.
 */
export function lateJobs(rows: CronRunRow[], schedules: CronSchedule[], now: Date): string[] {
  const byJob = new Map(rows.map((r) => [r.job, r]));
  const late: string[] = [];
  for (const { path, schedule } of schedules) {
    const job = jobName(path);
    const row = byJob.get(job);
    if (!row || !isDaily(schedule)) continue;
    const last = row.lastSucceededAt?.getTime() ?? 0;
    if (now.getTime() - last > DAILY_ALLOWANCE_MS) late.push(job);
  }
  return late;
}
