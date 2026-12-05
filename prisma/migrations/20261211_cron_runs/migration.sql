-- When each scheduled job last ran, for /api/health (src/lib/cron-heartbeat.ts).
CREATE TABLE "cron_runs" (
    "job" TEXT NOT NULL,
    "last_started_at" TIMESTAMP(3),
    "last_succeeded_at" TIMESTAMP(3),
    "last_failed_at" TIMESTAMP(3),
    "last_duration_ms" INTEGER,

    CONSTRAINT "cron_runs_pkey" PRIMARY KEY ("job")
);

-- The jobs scheduled today start their clock at the deployment: one that never
-- runs afterwards is reported a day later, rather than never.
INSERT INTO "cron_runs" ("job", "last_succeeded_at") VALUES
    ('cleanup', CURRENT_TIMESTAMP),
    ('reminders', CURRENT_TIMESTAMP),
    ('subscriptions', CURRENT_TIMESTAMP),
    ('pos-closures', CURRENT_TIMESTAMP),
    ('recurring-invoices', CURRENT_TIMESTAMP);
