import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import {
  withSuperAdmin,
  logAuditEvent,
  getClientIp,
} from "@/lib/admin-api-utils";
import { resolvePaidAt } from "@/lib/subscription-invoices";
import { issueIfPossible } from "@/lib/platform-invoices";
import { onTenantPaid } from "@/lib/referrals";

export const POST = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;
  const body = await req.json().catch(() => ({})) as {
    payment_method?: string | null;
    paid_at?: string | null;
    /** Whether to e-mail the invoice once issued; the billing default when absent. */
    send_email?: boolean;
  };
  const paidAt = resolvePaidAt(body.paid_at);
  if (!paidAt) {
    return NextResponse.json({ error: "Invalid payment date" }, { status: 400 });
  }

  const existing = await prisma.subscriptionInvoice.findUnique({
    where: { id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }
  if (existing.status === "paid") {
    return NextResponse.json(
      { error: "Invoice is already paid" },
      { status: 400 }
    );
  }

  const invoice = await prisma.subscriptionInvoice.update({
    where: { id },
    data: {
      status: "paid",
      paymentMethod: body.payment_method || null,
      paidAt,
    },
    include: {
      subscription: {
        include: {
          plan: { select: { id: true, name: true, slug: true } },
          tenant: { select: { id: true, name: true, slug: true } },
        },
      },
    },
  });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_invoice.mark_paid",
    targetType: "subscription_invoice",
    targetId: id,
    tenantId: existing.tenantId,
    metadata: {
      invoiceNumber: existing.invoiceNumber,
      paymentMethod: body.payment_method,
      paidAt: paidAt.toISOString(),
    },
    ipAddress: getClientIp(req),
  });

  // Paid is when it becomes a legal invoice: numbered, frozen, sent.
  const issue = await issueIfPossible(invoice.id, { sendEmail: typeof body.send_email === "boolean" ? body.send_email : undefined });
  await onTenantPaid(invoice.tenantId);
  const fresh = await prisma.subscriptionInvoice.findUnique({
    where: { id: invoice.id },
    select: { legalNumber: true, issuedAt: true },
  });
  return NextResponse.json(toSnakeCase({ ...invoice, ...fresh, issue }));
});
