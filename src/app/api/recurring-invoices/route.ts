import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions-server";
import { validateBody, isValidationError } from "@/lib/validate";
import { createRecurringInvoiceSchema } from "@/lib/validations";
import { nextRunDate, utcDay, utcToday } from "@/lib/recurring-schedule";
import { runDueNow } from "@/lib/recurring-invoices-server";
import { RECURRING_VIEW_INCLUDE, recurringView } from "@/lib/recurring-invoices-view";

export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "invoices", "view");
  if (denied) return denied;

  const schedules = await prisma.recurringInvoice.findMany({
    where: { tenantId },
    // ACTIVE, ENDED, PAUSED sort alphabetically; the page groups by status
    // itself, so this only has to be stable.
    orderBy: [{ nextRunDate: "asc" }, { createdAt: "desc" }],
    include: RECURRING_VIEW_INCLUDE,
  });
  return NextResponse.json(toSnakeCase(schedules.map(recurringView)));
});

const ALREADY_RECURRING = {
  error: "This invoice already belongs to a recurring series",
  code: "ALREADY_RECURRING",
};

/**
 * Make an invoice recurring: it becomes the first of a series, and the model
 * for the next one. A schedule whose first date is today produces its invoice
 * at once rather than waiting for tomorrow's run.
 */
export const POST = withAuth(async (req, { session, tenantId }) => {
  const denied = await requirePermission(session, "invoices", "create");
  if (denied) return denied;

  const body = await validateBody(req, createRecurringInvoiceSchema);
  if (isValidationError(body)) return body;

  const invoice = await prisma.invoice.findFirst({
    where: { tenantId, id: body.invoice_id },
    select: { id: true, recurringInvoiceId: true, isDownPaymentInvoice: true },
  });
  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  if (invoice.recurringInvoiceId) return NextResponse.json(ALREADY_RECURRING, { status: 409 });
  // A deposit invoice bills part of one quote: repeating it makes no sense.
  if (invoice.isDownPaymentInvoice) {
    return NextResponse.json(
      { error: "A down payment invoice cannot recur", code: "DOWN_PAYMENT" },
      { status: 400 }
    );
  }

  const today = utcToday();
  const first = utcDay(body.next_run_date);
  if (first.getTime() < today.getTime()) {
    return NextResponse.json(
      { error: "The next invoice date cannot be in the past", code: "DATE_IN_PAST" },
      { status: 400 }
    );
  }
  const endDate = body.end_date ? utcDay(body.end_date) : null;
  if (endDate && endDate.getTime() < first.getTime()) {
    return NextResponse.json(
      { error: "The end date is before the next invoice date", code: "END_BEFORE_START" },
      { status: 400 }
    );
  }

  const state = {
    frequency: body.frequency,
    interval: body.interval ?? 1,
    anchorDate: first,
    anchorCount: 0,
    generatedCount: 0,
    endDate,
    maxOccurrences: body.max_occurrences ?? null,
  };
  const next = nextRunDate(state);

  const schedule = await prisma.$transaction(async (tx) => {
    const created = await tx.recurringInvoice.create({
      data: {
        tenantId,
        frequency: state.frequency,
        interval: state.interval,
        anchorDate: first,
        nextRunDate: next,
        endDate,
        maxOccurrences: state.maxOccurrences,
        autoIssue: body.auto_issue ?? false,
        status: next ? "ACTIVE" : "ENDED",
        createdById: session.userId,
      },
    });
    // Claimed only if still free, so two tabs cannot put it in two series.
    const linked = await tx.invoice.updateMany({
      where: { tenantId, id: invoice.id, recurringInvoiceId: null },
      data: { recurringInvoiceId: created.id },
    });
    if (linked.count !== 1) throw new Error("ALREADY_RECURRING");
    return created;
  }).catch((err: unknown) => {
    if (err instanceof Error && err.message === "ALREADY_RECURRING") return null;
    throw err;
  });
  if (!schedule) return NextResponse.json(ALREADY_RECURRING, { status: 409 });

  await runDueNow(tenantId, schedule.id, today);

  const view = await prisma.recurringInvoice.findFirstOrThrow({
    where: { tenantId, id: schedule.id },
    include: RECURRING_VIEW_INCLUDE,
  });
  return NextResponse.json(toSnakeCase(recurringView(view)), { status: 201 });
});
