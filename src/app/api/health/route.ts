import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { CRON_SCHEDULES, lateJobs } from "@/lib/cron-heartbeat";

/**
 * Is the application up? For the uptime monitor polling from outside.
 *
 * 200 when the server runs, reaches the database and every scheduled job has
 * succeeded lately; 503 otherwise. A page that renders while every query fails
 * is down for the people using it, and a job that stopped running (no
 * reminders, no recurring invoices, no till closures) is an outage nobody
 * would otherwise notice (lib/cron-heartbeat.ts).
 *
 * Public (src/proxy.ts lets it past the session check, not past the rate
 * limit), so it names which check failed and nothing more: no error, no
 * version, no job name.
 */

// A database that hangs is as down as one that refuses; the monitor's own
// timeout must not be what decides.
const DB_TIMEOUT_MS = 5000;

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([
      prisma.cronRun.findMany({ select: { job: true, lastSucceededAt: true } }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), DB_TIMEOUT_MS);
      }),
    ]);
    // Only in production: elsewhere nothing runs the jobs on a schedule.
    if (process.env.NODE_ENV === "production" && lateJobs(rows, CRON_SCHEDULES, new Date()).length) {
      return NextResponse.json(
        { status: "error", database: "ok", jobs: "late" },
        { status: 503, headers: NO_STORE }
      );
    }
    return NextResponse.json({ status: "ok" }, { headers: NO_STORE });
  } catch {
    return NextResponse.json(
      { status: "error", database: "down" },
      { status: 503, headers: NO_STORE }
    );
  } finally {
    clearTimeout(timer);
  }
}
