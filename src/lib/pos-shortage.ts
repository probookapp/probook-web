import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { num } from "./money";
import { resolveExpenseCategoryId } from "./expense-category-server";

/**
 * What happens to the cash missing from a till at closing.
 *
 * The count at closing (PosSession.cashDifference, counted minus expected)
 * tells the owner money is missing; it does not say where it went. Two answers
 * cover what shops actually do:
 *
 *  - **written off**: the business takes the loss. It becomes an expense paid
 *    in cash, which is also what puts the cash journal back in step with the
 *    drawer — the journal counted every cash sale, and the money is not there.
 *  - **charged to an employee**: the cashier (or someone else) owes it. It
 *    becomes a StaffDebt, cash out of the drawer just the same, and it comes
 *    back as StaffRepayments — in money, or held back from wages.
 *
 * A surplus is shown and left alone: there is nothing to chase.
 *
 * Either answer can be taken back, which is how a mistake is corrected. An
 * expense deleted from the expenses page frees the session too (the foreign
 * key is ON DELETE SET NULL).
 */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The amount missing from a closed session's drawer, or 0 when nothing is. */
export function shortageOf(cashDifference: Prisma.Decimal | number | null | undefined): number {
  const difference = num(cashDifference);
  return difference < 0 ? round3(-difference) : 0;
}

/** The calendar day of a timestamp, as the Date a DATE column stores. */
const dayOf = (d: Date) => new Date(d.toISOString().slice(0, 10));

export class ShortageError extends Error {
  constructor(
    public code:
      | "NOT_FOUND"
      | "SESSION_OPEN"
      | "NO_SHORTAGE"
      | "ALREADY_SETTLED"
      | "NOT_SETTLED"
      | "EMPLOYEE_NOT_FOUND"
      | "ALREADY_REPAID",
    public status: number
  ) {
    super(code);
  }
}

export type ShortageInput =
  | { mode: "expense"; name: string; category_name?: string | null }
  | { mode: "staff"; user_id: string; reason?: string | null };

/** Write off, or charge to an employee, what a closed session is short. */
export async function settleShortage(
  tenantId: string,
  sessionId: string,
  actorId: string,
  input: ShortageInput
) {
  const session = await prisma.posSession.findFirst({
    where: { tenantId, id: sessionId },
    select: {
      id: true,
      status: true,
      closedAt: true,
      cashDifference: true,
      shortageExpense: { select: { id: true } },
      shortageStaffDebt: { select: { id: true } },
    },
  });
  if (!session) throw new ShortageError("NOT_FOUND", 404);
  if (session.status !== "CLOSED" || !session.closedAt) throw new ShortageError("SESSION_OPEN", 409);
  const amount = shortageOf(session.cashDifference);
  if (amount <= 0) throw new ShortageError("NO_SHORTAGE", 409);
  if (session.shortageExpense || session.shortageStaffDebt) throw new ShortageError("ALREADY_SETTLED", 409);
  const date = dayOf(session.closedAt);

  try {
    if (input.mode === "expense") {
      const categoryId = await resolveExpenseCategoryId(tenantId, { category_name: input.category_name ?? null });
      await prisma.expense.create({
        data: {
          tenantId,
          name: input.name.trim(),
          amount,
          date,
          categoryId: categoryId ?? null,
          // The money was in the drawer and is not any more: cash.
          paymentMethod: "especes",
          createdById: actorId,
          posSessionId: session.id,
        },
      });
    } else {
      const employee = await prisma.user.findFirst({
        where: { tenantId, id: input.user_id },
        select: { id: true },
      });
      if (!employee) throw new ShortageError("EMPLOYEE_NOT_FOUND", 400);
      await prisma.$transaction(async (tx) => {
        // Both answers at once would count the loss twice. The unique keys stop
        // two charges or two expenses; this read stops one of each.
        const expense = await tx.expense.findFirst({ where: { tenantId, posSessionId: session.id }, select: { id: true } });
        if (expense) throw new ShortageError("ALREADY_SETTLED", 409);
        await tx.staffDebt.create({
          data: {
            tenantId,
            userId: employee.id,
            posSessionId: session.id,
            amount,
            date,
            reason: input.reason?.trim() || null,
            createdById: actorId,
          },
        });
      });
    }
  } catch (error) {
    // Two people settling the same session at once: the second one loses.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ShortageError("ALREADY_SETTLED", 409);
    }
    throw error;
  }
}

/** Take back how a session's shortage was settled. */
export async function unsettleShortage(tenantId: string, sessionId: string) {
  const session = await prisma.posSession.findFirst({
    where: { tenantId, id: sessionId },
    select: {
      shortageExpense: { select: { id: true } },
      shortageStaffDebt: { select: { id: true, userId: true, amount: true } },
    },
  });
  if (!session) throw new ShortageError("NOT_FOUND", 404);

  if (session.shortageExpense) {
    await prisma.expense.delete({ where: { id: session.shortageExpense.id, tenantId } });
    return;
  }
  const debt = session.shortageStaffDebt;
  if (!debt) throw new ShortageError("NOT_SETTLED", 409);

  // Removing a charge the employee has already paid back would leave them
  // owed money by the business, with nothing to explain it. The repayment has
  // to be removed first.
  const balance = await balanceOf(tenantId, debt.userId);
  if (round3(balance - num(debt.amount)) < 0) throw new ShortageError("ALREADY_REPAID", 409);
  await prisma.staffDebt.delete({ where: { id: debt.id, tenantId } });
}

/** What one employee owes now: everything charged minus everything repaid. */
export async function balanceOf(tenantId: string, userId: string): Promise<number> {
  const [charged, repaid] = await Promise.all([
    prisma.staffDebt.aggregate({ where: { tenantId, userId }, _sum: { amount: true } }),
    prisma.staffRepayment.aggregate({ where: { tenantId, userId }, _sum: { amount: true } }),
  ]);
  return round3(num(charged._sum.amount) - num(repaid._sum.amount));
}

export interface StaffBalanceRow {
  userId: string;
  name: string;
  isActive: boolean;
  charged: number;
  repaid: number;
  balance: number;
}

/** Every employee who has ever been charged or has repaid, with their balance. */
export async function staffBalances(tenantId: string): Promise<StaffBalanceRow[]> {
  const [debts, repayments] = await Promise.all([
    prisma.staffDebt.groupBy({ by: ["userId"], where: { tenantId }, _sum: { amount: true } }),
    prisma.staffRepayment.groupBy({ by: ["userId"], where: { tenantId }, _sum: { amount: true } }),
  ]);
  const ids = [...new Set([...debts, ...repayments].map((r) => r.userId))];
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, displayName: true, username: true, isActive: true },
  });
  const chargedBy = new Map(debts.map((d) => [d.userId, num(d._sum.amount)]));
  const repaidBy = new Map(repayments.map((r) => [r.userId, num(r._sum.amount)]));
  return users
    .map((u) => {
      const charged = round3(chargedBy.get(u.id) ?? 0);
      const repaid = round3(repaidBy.get(u.id) ?? 0);
      return {
        userId: u.id,
        name: u.displayName || u.username,
        isActive: u.isActive,
        charged,
        repaid,
        balance: round3(charged - repaid),
      };
    })
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
}

export interface StaffLedgerEntry {
  id: string;
  kind: "debt" | "repayment";
  date: string;
  /** Signed: a charge adds to what is owed, a repayment takes from it. */
  amount: number;
  method: string | null;
  note: string | null;
  sessionId: string | null;
  registerName: string | null;
  balance: number;
}

/** One employee's charges and repayments, oldest first, with the running balance. */
export async function staffLedger(tenantId: string, userId: string) {
  const user = await prisma.user.findFirst({
    where: { tenantId, id: userId },
    select: { id: true, displayName: true, username: true },
  });
  if (!user) return null;
  const [debts, repayments] = await Promise.all([
    prisma.staffDebt.findMany({
      where: { tenantId, userId },
      include: { posSession: { select: { id: true, register: { select: { name: true } } } } },
    }),
    prisma.staffRepayment.findMany({ where: { tenantId, userId } }),
  ]);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const entries = [
    ...debts.map((d) => ({
      id: d.id,
      kind: "debt" as const,
      date: ymd(d.date),
      createdAt: d.createdAt,
      amount: num(d.amount),
      method: null,
      note: d.reason,
      sessionId: d.posSession?.id ?? null,
      registerName: d.posSession?.register.name ?? null,
    })),
    ...repayments.map((r) => ({
      id: r.id,
      kind: "repayment" as const,
      date: ymd(r.date),
      createdAt: r.createdAt,
      amount: -num(r.amount),
      method: r.method,
      note: r.notes,
      sessionId: null,
      registerName: null,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.getTime() - b.createdAt.getTime());

  let balance = 0;
  const ledger: StaffLedgerEntry[] = entries.map((e) => {
    balance = round3(balance + e.amount);
    return {
      id: e.id,
      kind: e.kind,
      date: e.date,
      amount: e.amount,
      method: e.method,
      note: e.note,
      sessionId: e.sessionId,
      registerName: e.registerName,
      balance,
    };
  });
  return { userId: user.id, name: user.displayName || user.username, balance, entries: ledger };
}
