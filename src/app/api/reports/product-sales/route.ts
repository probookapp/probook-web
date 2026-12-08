import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { reportRange } from "@/lib/report-range";
import { loadSales } from "@/lib/report-sales";

/**
 * Quantities and revenue per article — invoices, till tickets and credit notes
 * (returned quantities taken off), after every discount. See src/lib/report-sales.ts.
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const range = await reportRange(tenantId, req.url);
  const sales = await loadSales(tenantId, range);

  const byProduct: Record<
    string,
    { productId: string; productName: string; quantitySold: number; revenueBeforeTax: number; revenueTotal: number }
  > = {};

  for (const line of sales.flatMap((doc) => doc.lines)) {
    const p = (byProduct[line.key] ??= {
      productId: line.key,
      productName: line.name,
      quantitySold: 0,
      revenueBeforeTax: 0,
      revenueTotal: 0,
    });
    p.quantitySold += line.quantity;
    p.revenueBeforeTax += line.ht;
    p.revenueTotal += line.ttc;
  }

  const result = Object.values(byProduct).sort((a, b) => b.revenueBeforeTax - a.revenueBeforeTax);
  return NextResponse.json(toSnakeCase(result));
});
