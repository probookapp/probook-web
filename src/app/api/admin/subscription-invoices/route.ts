import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { issueIfPossible } from "@/lib/platform-invoices";
import { onTenantPaid } from "@/lib/referrals";
import { toSnakeCase, parseListPagination, nextCursorOf } from "@/lib/api-utils";
import { withPlatformAdmin, withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { REFERENCE_CURRENCY } from "@/lib/currencies";
import { generateSubInvoiceNumber, resolvePaidAt } from "@/lib/subscription-invoices";

export const GET = withPlatformAdmin(async (req) => {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const tenantId = searchParams.get("tenant_id");

  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  if (tenantId) where.tenantId = tenantId;

  // Opt-in cursor pagination (audit ADM-13): scalars + the nested one-row
  // subscription→plan/tenant references, same status filter, keyset order.
  const page = parseListPagination(req);
  if (page) {
    const cursorId = page.cursor
      ? (await prisma.subscriptionInvoice.findUnique({
          where: { id: page.cursor },
          select: { id: true },
        }))?.id ?? null
      : null;
    const data = await prisma.subscriptionInvoice.findMany({
      where,
      include: {
        // The credit note that cancelled it, if refunded after being issued.
        creditNotes: { select: { id: true, legalNumber: true, issuedData: true } },
        subscription: {
          include: {
            plan: { select: { id: true, name: true, slug: true, nameTranslations: true } },
            tenant: { select: { id: true, name: true, slug: true } },
            // The code behind a discount, shown with the amount it took off.
            coupon: { select: { code: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: page.limit,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    return NextResponse.json(
      toSnakeCase({ data, nextCursor: nextCursorOf(data, page.limit) })
    );
  }

  const invoices = await prisma.subscriptionInvoice.findMany({
    where,
    include: {
      // The credit note that cancelled it, if refunded after being issued.
      creditNotes: { select: { id: true, legalNumber: true, issuedData: true } },
      subscription: {
        include: {
          plan: { select: { id: true, name: true, slug: true, nameTranslations: true } },
          tenant: { select: { id: true, name: true, slug: true } },
          coupon: { select: { code: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(toSnakeCase(invoices));
});

// Create a subscription invoice for a subscription.
export const POST = withSuperAdmin(async (req: NextRequest, ctx) => {
  const body = (await req.json().catch(() => ({}))) as {
    subscription_id?: string;
    amount?: number; // centimes
    currency?: string;
    status?: string;
    period_start?: string;
    period_end?: string;
    paid_at?: string;
    payment_method?: string;
    send_email?: boolean;
  };

  if (!body.subscription_id || body.amount == null) {
    return NextResponse.json({ error: "Missing subscription_id or amount" }, { status: 400 });
  }

  const subscription = await prisma.subscription.findUnique({ where: { id: body.subscription_id } });
  if (!subscription) {
    return NextResponse.json({ error: "Subscription not found" }, { status: 404 });
  }

  const status = body.status === "paid" ? "paid" : "unpaid";
  const paidAt = status === "paid" ? resolvePaidAt(body.paid_at) : null;
  if (status === "paid" && !paidAt) {
    return NextResponse.json({ error: "Invalid payment date" }, { status: 400 });
  }
  const created = await prisma.subscriptionInvoice.create({
    data: {
      subscriptionId: subscription.id,
      tenantId: subscription.tenantId,
      invoiceNumber: generateSubInvoiceNumber(),
      amount: Math.round(body.amount),
      currency: body.currency || subscription.currency || REFERENCE_CURRENCY,
      status,
      paidAt,
      paymentMethod: status === "paid" ? body.payment_method || null : null,
      periodStart: body.period_start ? new Date(body.period_start) : subscription.currentPeriodStart,
      periodEnd: body.period_end ? new Date(body.period_end) : subscription.currentPeriodEnd,
    },
    include: {
      subscription: { include: { plan: true, tenant: { select: { id: true, name: true, slug: true } } } },
    },
  });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_invoice.create",
    targetType: "subscription_invoice",
    targetId: created.id,
    tenantId: subscription.tenantId,
    metadata: { amount: created.amount, status },
    ipAddress: getClientIp(req),
  });

  // Recorded as paid: issued now (numbered, frozen, sent to the business).
  const issue = status === "paid" ? await issueIfPossible(created.id, { sendEmail: typeof body.send_email === "boolean" ? body.send_email : undefined }) : null;
  if (status === "paid") await onTenantPaid(created.tenantId);
  const fresh = issue
    ? await prisma.subscriptionInvoice.findUnique({ where: { id: created.id }, select: { legalNumber: true, issuedAt: true } })
    : null;
  return NextResponse.json(toSnakeCase({ ...created, ...fresh, issue }), { status: 201 });
});
