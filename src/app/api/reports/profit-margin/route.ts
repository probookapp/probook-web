import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { reportRange } from "@/lib/report-range";
import { loadSales } from "@/lib/report-sales";

/**
 * Margin per article — the same sales as the other sales reports
 * (src/lib/report-sales.ts): after every discount, credit notes taken off,
 * their cost given back only when the goods returned to the shelf.
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const range = await reportRange(tenantId, req.url);
  const sales = await loadSales(tenantId, range);

  const byProduct: Record<
    string,
    { productId: string; productName: string; quantitySold: number; revenue: number; cost: number }
  > = {};

  for (const line of sales.flatMap((doc) => doc.lines)) {
    const p = (byProduct[line.key] ??= {
      productId: line.key,
      productName: line.name,
      quantitySold: 0,
      revenue: 0,
      cost: 0,
    });
    p.quantitySold += line.quantity;
    p.revenue += line.ht;
    p.cost += line.cost;
  }

  const result = Object.values(byProduct)
    .map((r) => {
      const margin = r.revenue - r.cost;
      return { ...r, margin, marginPercent: r.revenue !== 0 ? (margin / r.revenue) * 100 : 0 };
    })
    .sort((a, b) => b.margin - a.margin);

  return NextResponse.json(toSnakeCase(result));
});
