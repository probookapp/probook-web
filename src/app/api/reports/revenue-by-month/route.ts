import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { reportRange } from "@/lib/report-range";
import { loadSales } from "@/lib/report-sales";

/**
 * Revenue per month: issued invoices, till tickets and credit notes (taken
 * off), the same sales every other sales report counts — src/lib/report-sales.ts.
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const range = await reportRange(tenantId, req.url);
  const sales = await loadSales(tenantId, range);

  const months: Record<
    string,
    { revenueBeforeTax: number; revenueTotal: number; invoiceCount: number; posCount: number; creditNoteCount: number }
  > = {};

  for (const doc of sales) {
    const key = doc.date.slice(0, 7);
    const m = (months[key] ??= { revenueBeforeTax: 0, revenueTotal: 0, invoiceCount: 0, posCount: 0, creditNoteCount: 0 });
    m.revenueBeforeTax += doc.ht;
    m.revenueTotal += doc.ttc;
    if (doc.kind === "invoice") m.invoiceCount += 1;
    else if (doc.kind === "pos") m.posCount += 1;
    else m.creditNoteCount += 1;
  }

  const result = Object.entries(months)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, data]) => ({ period, ...data }));

  return NextResponse.json(toSnakeCase(result));
});
