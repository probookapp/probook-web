import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions-server";
import { validateBody, isValidationError } from "@/lib/validate";
import { updateRecurringInvoiceSchema } from "@/lib/validations";
import { nextRunDate, skipMissedOccurrences, utcDay, utcToday } from "@/lib/recurring-schedule";
import { runDueNow, scheduleState } from "@/lib/recurring-invoices-server";
import { RECURRING_VIEW_INCLUDE, recurringView } from "@/lib/recurring-invoices-view";

export const GET = withAuth(async (req, { tenantId, session, params }) => {
  const denied = await requirePermission(session, "invoices", "view");
  if (denied) return denied;

  const schedule = await prisma.recurringInvoice.findFirst({
    where: { tenantId, id: params?.id },
    include: RECURRING_VIEW_INCLUDE,
  });
  if (!schedule) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(recurringView(schedule)));
});

/**
 * Change the rhythm, the end, the issuing mode, or pause and resume.
 *
 * A new rhythm or next date re-anchors the series on that date. Resuming a
 * paused series skips the occurrences the pause covered instead of producing
 * them all at once. A series that had ended comes back to life when the change
 * gives it a future date (a later end, a higher limit).
 */
export const PUT = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "edit");
  if (denied) return denied;

  const body = await validateBody(req, updateRecurringInvoiceSchema);
  if (isValidationError(body)) return body;

  const row = await prisma.recurringInvoice.findFirst({ where: { tenantId, id: params?.id } });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const today = utcToday();
  const state = scheduleState(row);
  if (body.frequency) state.frequency = body.frequency;
  if (body.interval !== undefined) state.interval = body.interval;
  if (body.end_date !== undefined) state.endDate = body.end_date ? utcDay(body.end_date) : null;
  if (body.max_occurrences !== undefined) state.maxOccurrences = body.max_occurrences;

  if (state.endDate && body.end_date && state.endDate.getTime() < today.getTime()) {
    return NextResponse.json(
      { error: "The end date is in the past", code: "END_BEFORE_START" },
      { status: 400 }
    );
  }

  if (body.next_run_date) {
    const next = utcDay(body.next_run_date);
    if (next.getTime() < today.getTime()) {
      return NextResponse.json(
        { error: "The next invoice date cannot be in the past", code: "DATE_IN_PAST" },
        { status: 400 }
      );
    }
    state.anchorDate = next;
    state.anchorCount = state.generatedCount;
  } else if (body.frequency || body.interval !== undefined) {
    // Same next date, new rhythm from there on.
    state.anchorDate = row.nextRunDate ?? today;
    state.anchorCount = state.generatedCount;
  }

  let status: string = body.status ?? (row.status === "ENDED" ? "ACTIVE" : row.status);
  if (status === "ACTIVE" && row.status !== "ACTIVE" && !body.next_run_date) {
    Object.assign(state, skipMissedOccurrences(state, today));
  }
  const next = nextRunDate(state);
  if (!next) status = "ENDED";

  await prisma.recurringInvoice.update({
    where: { id: row.id },
    data: {
      frequency: state.frequency,
      interval: state.interval,
      anchorDate: state.anchorDate,
      anchorCount: state.anchorCount,
      endDate: state.endDate,
      maxOccurrences: state.maxOccurrences,
      nextRunDate: next,
      status,
      ...(body.auto_issue !== undefined ? { autoIssue: body.auto_issue } : {}),
      // A changed schedule starts with a clean slate.
      lastError: null,
    },
  });

  if (status === "ACTIVE") await runDueNow(tenantId, row.id, today);

  const view = await prisma.recurringInvoice.findFirstOrThrow({
    where: { tenantId, id: row.id },
    include: RECURRING_VIEW_INCLUDE,
  });
  return NextResponse.json(toSnakeCase(recurringView(view)));
});

/**
 * Stop the series for good. Its invoices stay exactly as they are (issued ones
 * cannot go anyway); they simply no longer belong to a series.
 */
export const DELETE = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "edit");
  if (denied) return denied;

  const deleted = await prisma.recurringInvoice.deleteMany({ where: { tenantId, id: params?.id } });
  if (deleted.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true });
});
