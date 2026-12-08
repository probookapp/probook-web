import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { reportRange } from "@/lib/report-range";

export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const range = await reportRange(tenantId, req.url);
  const expenses = await prisma.expense.findMany({
    where: { tenantId, date: range.dates },
  });

  const months: Record<string, { totalAmount: number; expenseCount: number }> = {};

  for (const exp of expenses) {
    // A calendar date: read in UTC, the server's own zone must not shift it.
    const key = exp.date.toISOString().slice(0, 7);
    if (!months[key]) {
      months[key] = { totalAmount: 0, expenseCount: 0 };
    }
    months[key].totalAmount += num(exp.amount);
    months[key].expenseCount += 1;
  }

  const result = Object.entries(months)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, data]) => ({
      period,
      ...data,
    }));

  return NextResponse.json(toSnakeCase(result));
});
