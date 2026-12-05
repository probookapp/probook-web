import { Prisma } from "@/generated/prisma/client";

/** What a schedule is shown with: the newest invoice of its series, and its size. */
export const RECURRING_VIEW_INCLUDE = {
  invoices: {
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    take: 1,
    select: {
      id: true,
      invoiceNumber: true,
      issueDate: true,
      total: true,
      status: true,
      client: { select: { id: true, name: true } },
    },
  },
  _count: { select: { invoices: true } },
} satisfies Prisma.RecurringInvoiceInclude;

type ScheduleWithView = Prisma.RecurringInvoiceGetPayload<{ include: typeof RECURRING_VIEW_INCLUDE }>;

/** Flattens the include into `last_invoice` and `invoice_count` (before toSnakeCase). */
export function recurringView({ invoices, _count, ...schedule }: ScheduleWithView) {
  return { ...schedule, lastInvoice: invoices[0] ?? null, invoiceCount: _count.invoices };
}
