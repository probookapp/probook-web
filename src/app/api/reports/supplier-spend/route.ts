import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { PAYABLE_PURCHASE_STATUSES } from "@/lib/purchase-status";
import { reportRange } from "@/lib/report-range";

export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const dateFilter = (await reportRange(tenantId, req.url)).dates;

  // Purchases: orders whose goods came in, fully or partly — the same orders the
  // VAT summary and the accounting export count. An order paid in advance but
  // not yet received is an advance to the supplier, not a purchase, and a
  // cancelled one bought nothing; counting them by "paid" put them here and
  // nowhere else. The money itself shows in the cash journal.
  const orders = await prisma.purchaseOrder.findMany({
    where: {
      tenantId,
      orderDate: dateFilter,
      status: { in: [...PAYABLE_PURCHASE_STATUSES] },
    },
    include: { supplier: true },
  });

  const bySupplier: Record<
    string,
    {
      supplierId: string;
      supplierName: string;
      orderCount: number;
      totalSpend: number;
    }
  > = {};

  for (const order of orders) {
    const key = order.supplierId;
    if (!bySupplier[key]) {
      bySupplier[key] = {
        supplierId: key,
        supplierName: order.supplier?.name || key,
        orderCount: 0,
        totalSpend: 0,
      };
    }
    bySupplier[key].orderCount += 1;
    bySupplier[key].totalSpend += num(order.total);
  }

  const result = Object.values(bySupplier).sort((a, b) => b.totalSpend - a.totalSpend);
  return NextResponse.json(toSnakeCase(result));
});
