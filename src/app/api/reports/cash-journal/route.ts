import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { buildCashJournal, type CashMovement } from "@/lib/cash-journal";
import { WAGE_DEDUCTION } from "@/lib/payment-methods";
import { JOURNAL_CASH_MOVEMENT_SOURCES } from "@/lib/pos-cash-movements";
import { buildReportRange, localMidnight, tenantTimeZone } from "@/lib/report-range";

/** A calendar date (@db.Date) as YYYY-MM-DD. */
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Money in and out, by where it sits (cash, cheques, bank), over a period,
 * with the balances it opens and closes on. See src/lib/cash-journal.ts.
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  // The business's own days: a till sale at 00:30 belongs to that day, not
  // to the previous UTC one.
  const period = buildReportRange(
    searchParams.get("startDate"),
    searchParams.get("endDate"),
    await tenantTimeZone(tenantId)
  );
  const { from, to } = period;

  const settings = await prisma.companySettings.findFirst({
    where: { tenantId },
    select: { cashJournalStart: true, openingCash: true, openingCheques: true, openingBank: true },
  });
  const start = settings?.cashJournalStart ? ymd(settings.cashJournalStart) : null;

  // Everything from the declared start (or from the beginning, when none is
  // declared) up to the end of the period: what came before the period makes
  // the balance it opens on.
  const range = {
    ...(start ? { gte: new Date(start) } : {}),
    lt: period.dates.lt,
  };
  // The same window for timestamps, cut at the business's local midnight.
  const instants = {
    ...(start ? { gte: localMidnight(start, period.timeZone) } : {}),
    lt: period.instants.lt,
  };

  const [
    payments,
    posPayments,
    supplierPayments,
    expenses,
    staffDebts,
    staffRepayments,
    tillMovements,
    cancelledTickets,
    ownerMovements,
  ] = await Promise.all([
    prisma.payment.findMany({
      where: { tenantId, paymentDate: range },
      select: {
        id: true,
        amount: true,
        paymentDate: true,
        paymentMethod: true,
        invoiceId: true,
        quoteId: true,
        invoice: { select: { invoiceNumber: true, status: true, client: { select: { name: true } } } },
        quote: { select: { quoteNumber: true, client: { select: { name: true } } } },
      },
    }),
    prisma.posPayment.findMany({
      where: {
        transaction: { tenantId, status: { not: "CANCELLED" }, transactionDate: instants },
        // Sold on the client's account: no money moved, nothing to place.
        paymentMethod: { not: "CREDIT" },
      },
      select: {
        id: true,
        amount: true,
        changeGiven: true,
        paymentMethod: true,
        transaction: { select: { ticketNumber: true, transactionDate: true, client: { select: { name: true } } } },
      },
    }),
    prisma.supplierPayment.findMany({
      where: { tenantId, paymentDate: range },
      select: {
        id: true,
        amount: true,
        paymentDate: true,
        paymentMethod: true,
        supplierId: true,
        purchaseOrderId: true,
        supplier: { select: { name: true } },
        purchaseOrder: { select: { orderNumber: true } },
      },
    }),
    prisma.expense.findMany({
      where: { tenantId, date: range },
      select: {
        id: true,
        name: true,
        amount: true,
        date: true,
        paymentMethod: true,
        createdBy: { select: { displayName: true } },
      },
    }),
    prisma.staffDebt.findMany({
      where: { tenantId, date: range },
      select: {
        id: true,
        amount: true,
        date: true,
        posSessionId: true,
        posSession: { select: { register: { select: { name: true } } } },
        user: { select: { displayName: true, username: true } },
      },
    }),
    // Held back from wages: no money moved, nothing for the journal.
    prisma.staffRepayment.findMany({
      where: { tenantId, date: range, method: { not: WAGE_DEDUCTION } },
      select: {
        id: true,
        amount: true,
        date: true,
        method: true,
        user: { select: { displayName: true, username: true } },
      },
    }),
    // Cash put into or taken out of a drawer by hand, refunds and cancelled
    // tickets handed back. A supplier paid from the drawer is already there as
    // its supplier payment, an owner's drawing as its treasury movement.
    prisma.posCashMovement.findMany({
      where: { tenantId, createdAt: instants, source: { in: [...JOURNAL_CASH_MOVEMENT_SOURCES] } },
      select: {
        id: true,
        movementType: true,
        amount: true,
        reason: true,
        reference: true,
        source: true,
        createdAt: true,
        sessionId: true,
        user: { select: { displayName: true, username: true } },
      },
    }),
    // A ticket cancelled while its till was open: its cash came in on the day
    // of the sale and went back on the day of the cancellation (the CANCEL
    // movement above). Dropping the sale instead rewrote the past: the day it
    // was rung up lost cash it had really taken.
    prisma.posTransaction.findMany({
      where: { tenantId, status: "CANCELLED", transactionDate: instants },
      select: { id: true, ticketNumber: true, transactionDate: true, client: { select: { name: true } } },
    }),
    prisma.treasuryMovement.findMany({
      where: { tenantId, date: range },
      select: {
        id: true,
        direction: true,
        amount: true,
        date: true,
        reason: true,
        method: true,
        createdBy: { select: { displayName: true, username: true } },
      },
    }),
  ]);

  // The cash a cancelled ticket handed back, keyed by ticket: only tickets
  // whose cancellation went through the drawer are put back on their sale day.
  const cancelledCash = cancelledTickets.length
    ? await prisma.posCashMovement.groupBy({
        by: ["reference"],
        where: { tenantId, source: "CANCEL", reference: { in: cancelledTickets.map((t) => t.ticketNumber) } },
        _sum: { amount: true },
      })
    : [];
  const handedBack = new Map(cancelledCash.map((c) => [c.reference, num(c._sum.amount)]));

  const movements: CashMovement[] = [
    ...payments.map((p) => {
      // Still on its quote: a deposit; otherwise the invoice it settles (a
      // deposit carried onto an invoice reads as that invoice's payment).
      // Money received against a draft invoice is an advance too: the draft
      // is no sale yet, so no sales report lists it.
      const onInvoice = p.invoiceId && p.invoice;
      const advance = !onInvoice || p.invoice!.status === "DRAFT";
      return {
        id: p.id,
        date: ymd(p.paymentDate),
        kind: advance ? ("quote_deposit" as const) : ("invoice_payment" as const),
        amount: num(p.amount),
        method: p.paymentMethod,
        reference: onInvoice ? p.invoice!.invoiceNumber : p.quote?.quoteNumber ?? "",
        party: onInvoice ? p.invoice!.client.name : p.quote?.client.name ?? null,
        link: onInvoice ? `/invoices/${p.invoiceId}` : p.quoteId ? `/quotes/${p.quoteId}` : null,
      };
    }),
    ...posPayments.map((p) => ({
      id: p.id,
      date: period.day(p.transaction.transactionDate),
      kind: "pos_sale" as const,
      // What stayed in the drawer: change handed back is not takings.
      amount: num(p.amount) - num(p.changeGiven),
      method: p.paymentMethod,
      reference: p.transaction.ticketNumber,
      party: p.transaction.client?.name ?? null,
      link: null,
    })),
    ...supplierPayments.map((p) => ({
      id: p.id,
      date: ymd(p.paymentDate),
      kind: "supplier_payment" as const,
      amount: -num(p.amount),
      method: p.paymentMethod,
      reference: p.purchaseOrder?.orderNumber ?? "",
      party: p.supplier.name,
      link: p.purchaseOrderId ? `/purchases/${p.purchaseOrderId}` : "/suppliers",
    })),
    ...expenses.map((e) => ({
      id: e.id,
      date: ymd(e.date),
      kind: "expense" as const,
      amount: -num(e.amount),
      method: e.paymentMethod,
      reference: e.name,
      party: e.createdBy?.displayName ?? null,
      link: "/expenses",
    })),
    ...staffDebts.map((d) => ({
      id: d.id,
      date: ymd(d.date),
      kind: "staff_debt" as const,
      amount: -num(d.amount),
      // It left the drawer: cash, whatever happens to it next.
      method: "especes",
      reference: d.posSession?.register.name ?? "",
      party: d.user.displayName || d.user.username,
      link: d.posSessionId ? `/pos-sessions/${d.posSessionId}` : "/pos-sessions/staff",
    })),
    ...staffRepayments.map((r) => ({
      id: r.id,
      date: ymd(r.date),
      kind: "staff_repayment" as const,
      amount: num(r.amount),
      method: r.method,
      reference: "",
      party: r.user.displayName || r.user.username,
      link: "/pos-sessions/staff",
    })),
    ...cancelledTickets
      .filter((t) => handedBack.has(t.ticketNumber))
      .map((t) => ({
        id: `cancelled-${t.id}`,
        date: period.day(t.transactionDate),
        kind: "pos_sale" as const,
        amount: handedBack.get(t.ticketNumber) ?? 0,
        method: "CASH",
        reference: t.ticketNumber,
        party: t.client?.name ?? null,
        link: null,
      })),
    ...tillMovements.map((m) => ({
      id: m.id,
      date: period.day(m.createdAt),
      kind: m.source === "MANUAL" ? ("till_movement" as const) : ("till_refund" as const),
      amount: m.movementType === "IN" ? num(m.amount) : -num(m.amount),
      // It is the drawer's cash, whatever the sale had been paid with.
      method: "especes",
      reference: m.source === "MANUAL" ? m.reason : (m.reference ?? m.reason),
      party: m.user.displayName || m.user.username,
      link: `/pos-sessions/${m.sessionId}`,
    })),
    ...ownerMovements.map((m) => ({
      id: m.id,
      date: ymd(m.date),
      kind: m.direction === "IN" ? ("owner_contribution" as const) : ("owner_withdrawal" as const),
      amount: m.direction === "IN" ? num(m.amount) : -num(m.amount),
      method: m.method,
      reference: m.reason,
      party: m.createdBy ? m.createdBy.displayName || m.createdBy.username : null,
      link: "/treasury",
    })),
  ];

  const journal = buildCashJournal(
    {
      start,
      cash: num(settings?.openingCash),
      cheque: num(settings?.openingCheques),
      bank: num(settings?.openingBank),
    },
    { from, to },
    movements
  );

  return NextResponse.json(toSnakeCase(journal));
});
