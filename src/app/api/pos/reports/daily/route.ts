import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { localMidnight, tenantTimeZone } from "@/lib/report-range";

export const GET = withAuth(async (req, { tenantId }) => {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date");
  const registerId = searchParams.get("registerId");

  if (!date) {
    return NextResponse.json({ error: "date parameter is required" }, { status: 400 });
  }

  // The business's own day: in UTC, a sale rung up at 00:30 in Algiers
  // landed on the previous day's report.
  const timeZone = await tenantTimeZone(tenantId);
  const dayStart = localMidnight(date, timeZone);
  const nextDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const dayEnd = new Date(localMidnight(nextDay, timeZone).getTime() - 1);

  const baseWhere = {
    tenantId,
    transactionDate: { gte: dayStart, lte: dayEnd },
    ...(registerId ? { registerId } : {}),
  };

  const transactions = await prisma.posTransaction.findMany({
    where: { ...baseWhere, status: "COMPLETED" },
    include: { payments: true, lines: true },
  });

  // Get register name if specific register requested (tenant-scoped — a foreign
  // register id must not leak another tenant's register name)
  let registerName: string | null = null;
  if (registerId) {
    const register = await prisma.posRegister.findFirst({
      where: { tenantId, id: registerId },
      select: { name: true },
    });
    if (!register) {
      return NextResponse.json({ error: "Register not found" }, { status: 404 });
    }
    registerName = register.name;
  }

  // Count distinct sessions
  const sessionIds = new Set(transactions.map((tx) => tx.sessionId));

  let totalSales = 0;
  let subtotal = 0;
  let taxAmount = 0;
  let cashSales = 0;
  let cardSales = 0;
  const byMethod = new Map<string, number>();

  for (const tx of transactions) {
    totalSales += num(tx.finalAmount);
    subtotal += num(tx.subtotal);
    taxAmount += num(tx.taxAmount);
    for (const p of tx.payments) {
      // Every method gets its own line: cheques and transfers used to
      // vanish from the breakdown while still counting in total sales,
      // so the Z-report could not be reconciled by hand.
      const method = p.paymentMethod.toUpperCase();
      byMethod.set(method, (byMethod.get(method) ?? 0) + num(p.amount));
      if (method === "CASH") cashSales += num(p.amount);
      else if (method === "CARD") cardSales += num(p.amount);
    }
  }

  // Cancelled transactions
  const cancelledTxs = await prisma.posTransaction.findMany({
    where: { ...baseWhere, status: "CANCELLED" },
  });
  const cancelledCount = cancelledTxs.length;
  const cancelledTotal = cancelledTxs.reduce((sum, tx) => sum + num(tx.finalAmount), 0);

  // The day's cash OUT movements (refunds, drops, cancellations, purchases paid
  // from the till) reduce the drawer, so net them off the cash figure to make
  // it tie to what's actually in the drawer.
  const outMovements = await prisma.posCashMovement.aggregate({
    where: {
      tenantId,
      movementType: "OUT",
      createdAt: { gte: dayStart, lte: dayEnd },
      ...(registerId ? { session: { registerId } } : {}),
    },
    _sum: { amount: true },
  });
  const cashOutTotal = num(outMovements._sum.amount);

  return NextResponse.json(
    toSnakeCase({
      date,
      registerId: registerId || null,
      registerName,
      sessionCount: sessionIds.size,
      transactionCount: transactions.length,
      totalSales,
      subtotal,
      taxAmount,
      // Gross cash collected on sales; cashOutTotal is the day's cash paid back
      // out; netCashSales = cashSales - cashOutTotal ties to the drawer.
      cashSales,
    // Legacy cash/card fields are kept; salesByMethod is the complete picture.
    // A list, not a map keyed by method: toSnakeCase rewrites object keys,
    // and it would turn "CASH" into "_c_a_s_h".
    salesByMethod: Array.from(byMethod, ([method, amount]) => ({ method, amount })),
      cashOutTotal,
      netCashSales: cashSales - cashOutTotal,
      cardSales,
      cancelledCount,
      cancelledTotal,
    })
  );
});
