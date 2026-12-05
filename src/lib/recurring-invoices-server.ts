import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { allocateDocumentNumber } from "@/lib/document-numbering";
import { formatInvoiceNumber, invoiceCopyData } from "@/lib/invoice-copy";
import { issueInvoice } from "@/lib/invoice-issue";
import {
  dueDateFor,
  isRecurringFrequency,
  nextRunDate,
  utcToday,
  type ScheduleState,
} from "@/lib/recurring-schedule";

/**
 * A cron that missed a few days catches up, but within reason: a series that
 * somehow fell years behind should not print a hundred invoices in one night.
 */
const MAX_CATCH_UP = 12;

/** Why a run could not do its job, shown on the schedule. */
export type RecurringRunError = "NO_MODEL_INVOICE" | "VARIANT_REQUIRED" | "ISSUE_FAILED";

export interface RecurringRunResult {
  generated: number;
  issued: number;
  error: RecurringRunError | null;
}

type ScheduleRow = Prisma.RecurringInvoiceGetPayload<object>;

export function scheduleState(row: ScheduleRow): ScheduleState {
  return {
    frequency: isRecurringFrequency(row.frequency) ? row.frequency : "MONTHLY",
    interval: row.interval,
    anchorDate: row.anchorDate,
    anchorCount: row.anchorCount,
    generatedCount: row.generatedCount,
    endDate: row.endDate,
    maxOccurrences: row.maxOccurrences,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/** Thrown inside the transaction when another run produced this occurrence first. */
class AlreadyProduced extends Error {}

/**
 * Produce every invoice of one schedule that is due by `today`.
 *
 * Each invoice is made from the newest invoice of the series and dated on the
 * day it was due, not on the day the job ran. The schedule's counters move in
 * the same transaction as the invoice is created, behind a compare-and-set on
 * the date being produced, so the nightly job and a user saving the schedule
 * at the same moment cannot both produce the same occurrence.
 *
 * When the schedule issues what it produces, a refusal (a line whose product
 * now needs a variant) leaves the draft in place and says why on the
 * schedule; the series goes on.
 */
export async function runRecurringInvoice(
  tenantId: string,
  scheduleId: string,
  today: Date = utcToday()
): Promise<RecurringRunResult> {
  const result: RecurringRunResult = { generated: 0, issued: 0, error: null };

  for (let i = 0; i < MAX_CATCH_UP; i++) {
    const schedule = await prisma.recurringInvoice.findFirst({ where: { tenantId, id: scheduleId } });
    if (!schedule || schedule.status !== "ACTIVE" || !schedule.nextRunDate) break;
    if (schedule.nextRunDate.getTime() > today.getTime()) break;

    const model = await prisma.invoice.findFirst({
      where: { tenantId, recurringInvoiceId: scheduleId },
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
      include: { lines: true, tags: { select: { tagId: true } } },
    });
    if (!model) {
      // Every invoice of the series was deleted: nothing left to copy.
      await prisma.recurringInvoice.updateMany({
        where: { tenantId, id: scheduleId },
        data: { status: "ENDED", nextRunDate: null, lastRunAt: new Date(), lastError: "NO_MODEL_INVOICE" },
      });
      result.error = "NO_MODEL_INVOICE";
      break;
    }

    const runDate = schedule.nextRunDate;
    const generatedCount = schedule.generatedCount + 1;
    const following = nextRunDate({ ...scheduleState(schedule), generatedCount });
    const settings = await prisma.companySettings.findFirst({
      where: { tenantId },
      select: { invoicePrefix: true },
    });

    let createdId: string | null = null;
    for (let attempt = 0; attempt < 3 && !createdId; attempt++) {
      try {
        createdId = await prisma.$transaction(async (tx) => {
          const claimed = await tx.recurringInvoice.updateMany({
            where: {
              tenantId,
              id: scheduleId,
              status: "ACTIVE",
              nextRunDate: runDate,
              generatedCount: schedule.generatedCount,
            },
            data: {
              generatedCount,
              nextRunDate: following,
              status: following ? "ACTIVE" : "ENDED",
              lastRunAt: new Date(),
              lastError: null,
            },
          });
          if (claimed.count !== 1) throw new AlreadyProduced();

          const counter = await allocateDocumentNumber(tx, tenantId, "nextInvoiceNumber");
          const created = await tx.invoice.create({
            data: {
              ...invoiceCopyData(model),
              tenantId,
              invoiceNumber: formatInvoiceNumber(settings?.invoicePrefix, counter),
              status: "DRAFT",
              issueDate: runDate,
              dueDate: dueDateFor(model.issueDate, model.dueDate, runDate),
              recurringInvoiceId: scheduleId,
              tags: { create: model.tags.map((t) => ({ tagId: t.tagId })) },
            },
            select: { id: true },
          });
          return created.id;
        });
      } catch (err) {
        if (err instanceof AlreadyProduced) return result;
        // A counter rewound by hand in the settings: allocate again.
        if (!isUniqueViolation(err) || attempt >= 2) throw err;
      }
    }
    if (!createdId) break;
    result.generated++;

    if (schedule.autoIssue) {
      const issued = await issueInvoice(tenantId, createdId, null);
      if (issued.ok) {
        result.issued++;
      } else {
        result.error = issued.code === "VARIANT_REQUIRED" ? "VARIANT_REQUIRED" : "ISSUE_FAILED";
        await prisma.recurringInvoice.updateMany({
          where: { tenantId, id: scheduleId },
          data: { lastError: result.error },
        });
      }
    }
  }

  return result;
}

/**
 * Produce what is due right after a user saved a schedule. The schedule is
 * saved whatever happens here: a failure is reported, and the nightly job
 * retries it, rather than answering an error for a change that did go through.
 */
export async function runDueNow(tenantId: string, scheduleId: string, today: Date) {
  try {
    await runRecurringInvoice(tenantId, scheduleId, today);
  } catch (error) {
    Sentry.captureException(error, { tags: { route: "/api/recurring-invoices", tenantId } });
  }
}

/**
 * The nightly job: every active schedule that is due, for every business that
 * can still use the application (not suspended, and subscribed or on trial).
 * A business locked out of its account keeps its schedules, but they wait: it
 * should not find a month of invoices it never saw, with their stock already
 * gone, the day it comes back.
 */
export async function runDueRecurringInvoices(now: Date = new Date()) {
  const today = utcToday(now);
  const due = await prisma.recurringInvoice.findMany({
    where: {
      status: "ACTIVE",
      nextRunDate: { lte: today },
      tenant: {
        status: { not: "suspended" },
        OR: [{ subscriptions: { some: { status: "active" } } }, { trialEndsAt: { gt: now } }],
      },
    },
    select: { id: true, tenantId: true },
    orderBy: { nextRunDate: "asc" },
  });

  let generated = 0;
  let issued = 0;
  const failed: string[] = [];
  // One schedule's failure must not cost the others their invoices.
  for (const schedule of due) {
    try {
      const run = await runRecurringInvoice(schedule.tenantId, schedule.id, today);
      generated += run.generated;
      issued += run.issued;
    } catch (error) {
      failed.push(schedule.id);
      Sentry.captureException(error, {
        tags: { route: "/api/cron/recurring-invoices", tenantId: schedule.tenantId },
      });
    }
  }
  return { schedules_due: due.length, schedules_failed: failed.length, invoices_generated: generated, invoices_issued: issued };
}
