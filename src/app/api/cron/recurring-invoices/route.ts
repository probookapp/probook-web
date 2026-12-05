import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { cronJob } from "@/lib/cron-monitor";
import { runDueRecurringInvoices } from "@/lib/recurring-invoices-server";

// Daily recurring-invoice job (vercel.json schedules it at 05:00 UTC, 06:00 in
// Algeria, before anyone opens the shop). Produces every invoice that is due,
// issuing it when its schedule says so. Idempotent: each occurrence is claimed
// with a compare-and-set on the schedule, so a rerun produces nothing twice.
export const GET = cronJob("recurring-invoices", async () => {
  try {
    return NextResponse.json(await runDueRecurringInvoices());
  } catch (error) {
    console.error("Cron recurring invoices error:", error);
    Sentry.captureException(error, { tags: { route: "/api/cron/recurring-invoices" } });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
});
