import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { validateBody, isValidationError } from "@/lib/validate";
import { reclassifyMethodSchema } from "@/lib/validations";
import { TRACKED_METHOD_SPELLINGS, moneyBucket, toSupplierPaymentMethod } from "@/lib/payment-methods";
import { journalInvoicePayment } from "@/lib/pos-journal";

/** A real cap: a business with more than this has a bigger problem than a list. */
const LIMIT = 500;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Every operation recorded with no known payment method ("autre", or an
 * expense from before methods existed), whatever its date. The cash journal
 * lists them but counts them in no balance, so a payment marked paid with
 * "autre" was paid on the invoice and missing from the drawer. Here they can
 * be given their real method instead of being deleted and entered again.
 */
export const GET = withAuth(async (_req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;

  const untracked = { notIn: TRACKED_METHOD_SPELLINGS };
  const [payments, expenses, supplierPayments] = await Promise.all([
    prisma.payment.findMany({
      where: { tenantId, paymentMethod: untracked },
      orderBy: { paymentDate: "desc" },
      take: LIMIT,
      select: {
        id: true,
        amount: true,
        paymentDate: true,
        paymentMethod: true,
        invoiceId: true,
        quoteId: true,
        invoice: { select: { invoiceNumber: true, client: { select: { name: true } } } },
        quote: { select: { quoteNumber: true, client: { select: { name: true } } } },
      },
    }),
    prisma.expense.findMany({
      where: { tenantId, OR: [{ paymentMethod: null }, { paymentMethod: untracked }] },
      orderBy: { date: "desc" },
      take: LIMIT,
      select: { id: true, name: true, amount: true, date: true, paymentMethod: true },
    }),
    prisma.supplierPayment.findMany({
      where: { tenantId, paymentMethod: untracked },
      orderBy: { paymentDate: "desc" },
      take: LIMIT,
      select: {
        id: true,
        amount: true,
        paymentDate: true,
        paymentMethod: true,
        purchaseOrderId: true,
        supplier: { select: { name: true } },
        purchaseOrder: { select: { orderNumber: true } },
      },
    }),
  ]);

  const rows = [
    ...payments.map((p) => ({
      kind: "payment" as const,
      id: p.id,
      date: ymd(p.paymentDate),
      amount: num(p.amount),
      method: p.paymentMethod,
      reference: p.invoice?.invoiceNumber ?? p.quote?.quoteNumber ?? "",
      party: p.invoice?.client.name ?? p.quote?.client.name ?? null,
      link: p.invoiceId ? `/invoices/${p.invoiceId}` : p.quoteId ? `/quotes/${p.quoteId}` : null,
    })),
    ...expenses.map((e) => ({
      kind: "expense" as const,
      id: e.id,
      date: ymd(e.date),
      amount: -num(e.amount),
      method: e.paymentMethod,
      reference: e.name,
      party: null,
      link: "/expenses",
    })),
    ...supplierPayments.map((p) => ({
      kind: "supplier_payment" as const,
      id: p.id,
      date: ymd(p.paymentDate),
      amount: -num(p.amount),
      method: p.paymentMethod,
      reference: p.purchaseOrder?.orderNumber ?? "",
      party: p.supplier.name,
      link: p.purchaseOrderId ? `/purchases/${p.purchaseOrderId}` : "/suppliers",
    })),
  ]
    // The database filter is by spelling; the bucket is the rule.
    .filter((r) => moneyBucket(r.method) === null)
    .sort((a, b) => b.date.localeCompare(a.date));

  return NextResponse.json(toSnakeCase(rows));
});

/** Give one of them its real method. Only the method changes. */
export const PUT = withAuth(async (req, { tenantId, session }) => {
  const body = await validateBody(req, reclassifyMethodSchema);
  if (isValidationError(body)) return body;

  if (body.kind === "payment") {
    const existing = await prisma.payment.findFirst({ where: { tenantId, id: body.id } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
    // A payment answers to its invoice; a deposit still on its quote, to the quote.
    const denied = await requirePermission(session, existing.invoiceId ? "invoices" : "quotes", "edit");
    if (denied) return denied;
    await prisma.$transaction(async (tx) => {
      // The secured journal is never rewritten: the old entry is taken back
      // and the corrected one recorded, as for any edited payment.
      await journalInvoicePayment(tx, { tenantId, userId: session.userId, kind: "PAYMENT_REVERSAL", payment: existing });
      const updated = await tx.payment.update({
        where: { tenantId, id: existing.id },
        data: { paymentMethod: body.method },
      });
      await journalInvoicePayment(tx, { tenantId, userId: session.userId, kind: "PAYMENT", payment: updated });
    });
    return NextResponse.json({ ok: true });
  }

  if (body.kind === "expense") {
    const denied = await requirePermission(session, "expenses", "edit");
    if (denied) return denied;
    const { count } = await prisma.expense.updateMany({
      where: { tenantId, id: body.id },
      data: { paymentMethod: body.method },
    });
    if (!count) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  const denied = await requirePermission(session, "suppliers", "edit");
  if (denied) return denied;
  const { count } = await prisma.supplierPayment.updateMany({
    where: { tenantId, id: body.id },
    data: { paymentMethod: toSupplierPaymentMethod(body.method) ?? "CASH" },
  });
  if (!count) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
});
