import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions-server";
import { invoiceMarkPaidSchema } from "@/lib/validations";
import { num } from "@/lib/money";
import { journalInvoicePayment } from "@/lib/pos-journal";
import { resolvePaymentMethod } from "@/lib/payment-methods";

const EPSILON = 0.01;

export const POST = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "edit");
  if (denied) return denied;

  // The UI sends this request without a body, so an empty/absent JSON payload
  // must stay valid — parse leniently, then validate whatever was sent.
  const raw = await req.json().catch(() => ({}));
  const parsed = invoiceMarkPaidSchema.safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
    return NextResponse.json({ error: "Validation failed", details: errors }, { status: 400 });
  }
  const body = parsed.data;

  // Read, top-up payment and status flip happen in ONE transaction so a
  // double-invocation (double-click, offline replay) cannot record the
  // remaining amount twice (audit SALE-9).
  const result = await prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findFirst({
      where: { tenantId, id: params?.id },
      include: { payments: true, client: { select: { defaultPaymentMethod: true } } },
    });
    if (!invoice) return null;
    // Same rule as the button, which only issued invoices show: a draft has to
    // be issued first, or it would be PAID with no hash and no stock out.
    if (invoice.status === "DRAFT") return "DRAFT" as const;

    // The amount owed includes the stamp duty snapshot (droit de timbre).
    const amountOwed = num(invoice.total) + num(invoice.stampDuty);
    const paidSoFar = invoice.payments.reduce((sum, p) => sum + num(p.amount), 0);
    const remaining = Math.round((amountOwed - paidSoFar) * 100) / 100;

    // Atomically claim the PAID transition. Two concurrent calls (double-click,
    // offline replay) both computed `remaining` from the same unlocked read;
    // only the one that actually flips the status (count === 1) may top up, so
    // the balance can never be recorded twice.
    const flipped = await tx.invoice.updateMany({
      where: { tenantId, id: invoice.id, status: { not: "PAID" } },
      data: { status: "PAID" },
    });

    if (flipped.count === 1 && remaining > EPSILON) {
      // Nobody said how the balance was paid: take the invoice's own mention,
      // then how this client usually pays, then the business's habit. Never
      // "autre" — no treasury balance would count that money.
      const settings = body?.payment_method
        ? null
        : await tx.companySettings.findUnique({ where: { tenantId }, select: { defaultPaymentMethod: true } });
      const paymentMethod = resolvePaymentMethod(
        body?.payment_method,
        invoice.paymentMethod,
        invoice.client?.defaultPaymentMethod,
        settings?.defaultPaymentMethod
      );
      const created = await tx.payment.create({
        data: {
          tenantId,
          invoiceId: invoice.id,
          amount: remaining,
          paymentDate: new Date(),
          paymentMethod,
          reference: body?.reference || null,
          notes: body?.notes || null,
        },
      });
      await journalInvoicePayment(tx, { tenantId, userId: session.userId, kind: "PAYMENT", payment: created });
    }

    return tx.invoice.findFirst({
      where: { tenantId, id: invoice.id },
      include: { lines: { orderBy: { position: "asc" } }, client: true, payments: true },
    });
  });

  if (!result) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (result === "DRAFT") {
    return NextResponse.json({ error: "Issue the invoice before marking it paid" }, { status: 400 });
  }
  return NextResponse.json(toSnakeCase(result));
});
