import { NextResponse, type NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/db";
import { isCronAuthorized } from "@/lib/cron-auth";

/**
 * Wrap a scheduled job: guard it, then record the run in `cron_runs`.
 *
 * A job that fails already reports itself to Sentry (each one captures its
 * exception). What no exception can report is a job that stopped running at
 * all, so every run leaves its start and its outcome here, and /api/health
 * answers 503 when a job has gone too long without succeeding
 * (lib/cron-heartbeat.ts) — which the uptime monitor polling it raises as an
 * alert. Sentry's own cron monitors would do this too, but only one of them
 * is free.
 *
 * The guard comes first: a refused call is not a run of the job.
 */
export function cronJob(job: string, handler: (req: NextRequest) => Promise<Response>) {
  return async (req: NextRequest): Promise<Response> => {
    if (!isCronAuthorized(req, job)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const startedAt = new Date();
    await record(job, { lastStartedAt: startedAt });
    let ok = false;
    try {
      const res = await handler(req);
      ok = res.status < 500;
      return res;
    } finally {
      const now = new Date();
      await record(job, {
        ...(ok ? { lastSucceededAt: now } : { lastFailedAt: now }),
        lastDurationMs: now.getTime() - startedAt.getTime(),
      });
    }
  };
}

/** Bookkeeping must never cost the job its run: a failure is only reported. */
async function record(
  job: string,
  data: { lastStartedAt?: Date; lastSucceededAt?: Date; lastFailedAt?: Date; lastDurationMs?: number }
) {
  try {
    await prisma.cronRun.upsert({ where: { job }, create: { job, ...data }, update: data });
  } catch (error) {
    Sentry.captureException(error, { tags: { route: `/api/cron/${job}`, step: "cron_runs" } });
  }
}
