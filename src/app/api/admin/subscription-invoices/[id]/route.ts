import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { issueIfPossible, issueCreditNote, notifyDocument, getBillingSettings } from "@/lib/platform-invoices";
import { onTenantPaid } from "@/lib/referrals";
import { toSnakeCase } from "@/lib/api-utils";
import { withPlatformAdmin, withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { SUBSCRIPTION_INVOICE_STATUSES, UNSETTLED_INVOICE_STATUSES, resolvePaidAt } from "@/lib/subscription-invoices";

const ALLOWED_STATUSES: readonly string[] = SUBSCRIPTION_INVOICE_STATUSES;
const PAYMENT_METHODS = ["cash", "bank_transfer", "online"];

export const GET = withPlatformAdmin(async (_req, ctx) => {
  const id = ctx.params?.id;
  const invoice = await prisma.subscriptionInvoice.findUnique({
    where: { id },
    include: {
      subscription: {
        include: {
          plan: { select: { id: true, name: true, slug: true, nameTranslations: true } },
          tenant: { select: { id: true, name: true, slug: true } },
          coupon: { select: { code: true } },
        },
      },
    },
  });
  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }
  return NextResponse.json(toSnakeCase(invoice));
});

// Edit an invoice (amount/currency/period/status) or refund it (status="refunded").
export const PUT = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  const body = (await req.json().catch(() => ({}))) as {
    amount?: number;
    currency?: string;
    status?: string;
    period_start?: string;
    period_end?: string;
    payment_method?: string;
    paid_at?: string;
    send_email?: boolean;
    /** Why it is refunded, printed on the credit note. */
    reason?: string;
  };

  if (body.status && !ALLOWED_STATUSES.includes(body.status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }

  const existing = await prisma.subscriptionInvoice.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  // An issued invoice is a legal document: only a refund may still be
  // recorded on it. Any other correction goes through a new document.
  if (existing.legalNumber) {
    const onlyRefund =
      body.status === "refunded" &&
      Object.keys(body).every((k) => k === "status" || k === "send_email" || k === "reason");
    if (!onlyRefund) {
      return NextResponse.json(
        { error: "This invoice has been issued and can no longer be changed.", code: "INVOICE_ISSUED" },
        { status: 409 }
      );
    }
  }

  // Refunding an issued invoice cancels it with a credit note: the invoice
  // itself stays as issued (status aside), the avoir carries the refund.
  if (existing.legalNumber && body.status === "refunded") {
    if (existing.status === "refunded") {
      return NextResponse.json({ error: "This invoice is already refunded." }, { status: 409 });
    }
    const note = await prisma.$transaction(async (tx) => {
      const created = await issueCreditNote(tx, id!, body.reason?.trim() || null);
      await tx.subscriptionInvoice.update({ where: { id }, data: { status: "refunded" } });
      return created;
    });
    const send = typeof body.send_email === "boolean" ? body.send_email : (await getBillingSettings())?.emailInvoices ?? true;
    const emailed = note && send ? await notifyDocument("credit_note", note.id) : false;
    await logAuditEvent({
      actorType: "platform_admin",
      actorId: ctx.adminId,
      action: "subscription_invoice.refund",
      targetType: "subscription_invoice",
      targetId: id,
      tenantId: existing.tenantId,
      metadata: { invoiceNumber: existing.legalNumber, creditNote: note?.legalNumber, reason: body.reason ?? null },
      ipAddress: getClientIp(req),
    });
    const updated = await prisma.subscriptionInvoice.findUnique({ where: { id }, include: { creditNotes: true } });
    return NextResponse.json(toSnakeCase({ ...updated, credit_note: note, emailed }));
  }

  const nextStatus = body.status ?? existing.status;
  // How and when it was paid can be corrected after the fact: a payment
  // recorded as cash that came by transfer used to be fixable only in the DB.
  if (body.payment_method !== undefined && !PAYMENT_METHODS.includes(body.payment_method)) {
    return NextResponse.json({ error: "Invalid payment method" }, { status: 400 });
  }
  let paidAt: Date | null = null;
  if (nextStatus === "paid") {
    paidAt = body.paid_at !== undefined ? resolvePaidAt(body.paid_at) : existing.paidAt ?? new Date();
    if (!paidAt) return NextResponse.json({ error: "Invalid payment date" }, { status: 400 });
  }
  const updated = await prisma.subscriptionInvoice.update({
    where: { id },
    data: {
      amount: body.amount != null ? Math.round(body.amount) : existing.amount,
      currency: body.currency ?? existing.currency,
      status: nextStatus,
      // paidAt reflects paid state; refund/unpaid clears it.
      paidAt,
      paymentMethod:
        nextStatus === "paid" || nextStatus === "refunded"
          ? body.payment_method ?? existing.paymentMethod
          : null,
      periodStart: body.period_start ? new Date(body.period_start) : existing.periodStart,
      periodEnd: body.period_end ? new Date(body.period_end) : existing.periodEnd,
    },
    include: {
      subscription: { include: { plan: true, tenant: { select: { id: true, name: true, slug: true } } } },
    },
  });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: body.status === "refunded" ? "subscription_invoice.refund" : "subscription_invoice.update",
    targetType: "subscription_invoice",
    targetId: id,
    tenantId: existing.tenantId,
    metadata: { changes: body },
    ipAddress: getClientIp(req),
  });

  // Becoming paid here issues it, like the mark-paid action does.
  const issue =
    nextStatus === "paid" && !existing.legalNumber ? await issueIfPossible(id!, { sendEmail: typeof body.send_email === "boolean" ? body.send_email : undefined }) : null;
  if (nextStatus === "paid" && existing.status !== "paid") await onTenantPaid(existing.tenantId);
  const fresh = issue
    ? await prisma.subscriptionInvoice.findUnique({ where: { id }, select: { legalNumber: true, issuedAt: true } })
    : null;
  return NextResponse.json(toSnakeCase({ ...updated, ...fresh, issue }));
});

// Delete an invoice that should never have been issued. Only one no money
// moved on (unpaid, or void): a paid or refunded invoice is a record of a real
// payment and stays.
export const DELETE = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  const existing = await prisma.subscriptionInvoice.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }
  if (!(UNSETTLED_INVOICE_STATUSES as readonly string[]).includes(existing.status)) {
    return NextResponse.json(
      { error: "A paid or refunded invoice cannot be deleted" },
      { status: 409 }
    );
  }

  await prisma.subscriptionInvoice.delete({ where: { id } });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_invoice.delete",
    targetType: "subscription_invoice",
    targetId: id,
    tenantId: existing.tenantId,
    metadata: {
      invoiceNumber: existing.invoiceNumber,
      amount: existing.amount,
      currency: existing.currency,
      status: existing.status,
    },
    ipAddress: getClientIp(req),
  });

  return new NextResponse(null, { status: 204 });
});
