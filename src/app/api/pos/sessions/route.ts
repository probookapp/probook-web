import { NextResponse } from "next/server";
import { withAuth, toSnakeCase, parseListPagination, nextCursorOf } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { shortageOf } from "@/lib/pos-shortage";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Every till session, newest first, for the office: who ran which register,
 * what it sold, and what the count at closing found.
 *
 * Reading it is a manager's business, not the cashier's, so it asks for the
 * reports permission rather than the till's.
 *
 * Filters: register_id, user_id, status = open | closed | short (any shortage)
 * | unsettled (a shortage nobody has dealt with yet).
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const registerId = searchParams.get("register_id");
  const userId = searchParams.get("user_id");
  const status = searchParams.get("status");

  const where: Prisma.PosSessionWhereInput = {
    tenantId,
    ...(registerId ? { registerId } : {}),
    ...(userId ? { userId } : {}),
    ...(status === "open" ? { status: "OPEN" } : {}),
    ...(status === "closed" ? { status: "CLOSED" } : {}),
    ...(status === "short" || status === "unsettled" ? { status: "CLOSED", cashDifference: { lt: 0 } } : {}),
    ...(status === "unsettled" ? { shortageExpense: { is: null }, shortageStaffDebt: { is: null } } : {}),
  };

  const page = parseListPagination(req) ?? { limit: 50, cursor: null };
  const cursorId = page.cursor
    ? (await prisma.posSession.findFirst({ where: { tenantId, id: page.cursor }, select: { id: true } }))?.id ?? null
    : null;

  const sessions = await prisma.posSession.findMany({
    where,
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    take: page.limit,
    ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    include: {
      register: { select: { id: true, name: true } },
      user: { select: { id: true, displayName: true, username: true } },
      shortageExpense: { select: { id: true } },
      shortageStaffDebt: { select: { id: true, user: { select: { displayName: true, username: true } } } },
    },
  });

  // Sales per session in one query rather than one per row.
  const totals = sessions.length
    ? await prisma.posTransaction.groupBy({
        by: ["sessionId"],
        where: { tenantId, sessionId: { in: sessions.map((s) => s.id) }, status: "COMPLETED" },
        _sum: { finalAmount: true },
        _count: { _all: true },
      })
    : [];
  const totalOf = new Map(totals.map((t) => [t.sessionId, t]));

  const data = sessions.map((s) => {
    const sold = totalOf.get(s.id);
    return {
      id: s.id,
      status: s.status,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      openingFloat: s.openingFloat,
      expectedCash: s.expectedCash,
      actualCash: s.actualCash,
      cashDifference: s.cashDifference,
      register: s.register,
      userId: s.user.id,
      userName: s.user.displayName || s.user.username,
      totalSales: num(sold?._sum.finalAmount),
      transactionCount: sold?._count._all ?? 0,
      shortage: s.status === "CLOSED" ? shortageOf(s.cashDifference) : 0,
      settlement: s.shortageExpense
        ? { kind: "expense" }
        : s.shortageStaffDebt
          ? { kind: "staff", employeeName: s.shortageStaffDebt.user.displayName || s.shortageStaffDebt.user.username }
          : null,
    };
  });

  return NextResponse.json(toSnakeCase({ data, nextCursor: nextCursorOf(data, page.limit) }));
});
