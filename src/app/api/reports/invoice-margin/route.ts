import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { invoiceMarginReport } from "@/lib/invoice-margin";
import { reportRange } from "@/lib/report-range";
import { loadSales } from "@/lib/report-sales";

/** Margin, payments and balance of each invoice issued in the period, with the period's expenses. */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const period = await reportRange(tenantId, req.url);
  const range = period.dates;

  const [invoices, expenses, tillSales] = await Promise.all([
    prisma.invoice.findMany({
      where: { tenantId, status: { in: ["PAID", "ISSUED"] }, issueDate: range },
      select: {
        id: true,
        invoiceNumber: true,
        clientId: true,
        issueDate: true,
        status: true,
        subtotal: true,
        total: true,
        stampDuty: true,
        client: { select: { name: true } },
        lines: {
          select: {
            productId: true,
            quantity: true,
            costPriceSnapshot: true,
            isSubtotalLine: true,
            isBundleHeader: true,
          },
        },
        payments: { select: { amount: true } },
        creditNotes: {
          where: { status: "ISSUED" },
          select: {
            subtotal: true,
            total: true,
            restocked: true,
            lines: { select: { productId: true, quantity: true } },
          },
        },
      },
    }),
    prisma.expense.findMany({ where: { tenantId, date: range }, select: { amount: true } }),
    // The till's own sales and refunds, the same reading as the sales reports.
    loadSales(tenantId, period, { kinds: ["pos", "credit_note"] }),
  ]);
  const till = tillSales.filter((d) => d.kind === "pos" || d.tillRefund);

  const report = invoiceMarginReport(
    invoices.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      clientId: inv.clientId,
      clientName: inv.client.name,
      issueDate: inv.issueDate.toISOString().slice(0, 10),
      status: inv.status,
      subtotal: num(inv.subtotal),
      total: num(inv.total),
      stampDuty: num(inv.stampDuty),
      lines: inv.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        costPriceSnapshot: num(l.costPriceSnapshot),
        isSubtotalLine: l.isSubtotalLine,
        isBundleHeader: l.isBundleHeader,
      })),
      payments: inv.payments.map((p) => ({ amount: num(p.amount) })),
      creditNotes: inv.creditNotes.map((c) => ({
        subtotal: num(c.subtotal),
        total: num(c.total),
        restocked: c.restocked,
        lines: c.lines,
      })),
    })),
    expenses.map((e) => ({ amount: num(e.amount) })),
    {
      revenue: till.reduce((s, d) => s + d.ht, 0),
      cost: till.reduce((s, d) => s + d.cost, 0),
      ticketCount: till.filter((d) => d.kind === "pos").length,
    }
  );

  return NextResponse.json(toSnakeCase(report));
});
