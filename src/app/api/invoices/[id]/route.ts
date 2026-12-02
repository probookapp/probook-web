import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { calculateDocumentTotals } from "@/lib/document-totals";
import { documentLineRows } from "@/lib/bundles";
import { normalizeBundleLines } from "@/lib/bundles-server";
import { resolveOperationNature } from "@/lib/operation-nature-server";
import { requirePermission } from "@/lib/permissions-server";
import { flattenTags, TAGS_INCLUDE } from "@/lib/document-tags";
import { validateBody, isValidationError } from "@/lib/validate";
import { rejectInvalidLineVariants } from "@/lib/document-line-variants";
import { updateInvoiceSchema } from "@/lib/validations";
import { DEFAULT_IS_CASH_SALE } from "@/lib/stamp-duty";


export const GET = withAuth(async (req, { tenantId, session, params }) => {
  const denied = await requirePermission(session, "invoices", "view");
  if (denied) return denied;
  const invoice = await prisma.invoice.findFirst({
    where: { tenantId, id: params?.id },
    include: {
      lines: { orderBy: { position: "asc" } },
      client: true,
      payments: true,
      ...TAGS_INCLUDE,
    },
  });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(flattenTags(invoice)));
});

export const PUT = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "edit");
  if (denied) return denied;

  const body = await validateBody(req, updateInvoiceSchema);
  if (isValidationError(body)) return body;
  const badVariant = await rejectInvalidLineVariants(tenantId, body.lines ?? []);
  if (badVariant) return badVariant;
  // Packs arrive as a header plus its components; see src/lib/bundles-server.ts.
  const bundleLines = await normalizeBundleLines(tenantId, body.lines ?? [], { priced: true });
  if (bundleLines instanceof NextResponse) return bundleLines;

  // Tenant-scoped existence check BEFORE any write: without it the old code's
  // unscoped line deleteMany let any tenant wipe another tenant's invoice lines
  // (audit SEC-3).
  const existing = await prisma.invoice.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, status: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Issued/paid invoices are immutable (audit SALE-14): editing them would
  // invalidate the integrity hash and the frozen COGS snapshots. Corrections go
  // through a credit note; status transitions go through issue/mark-paid.
  if (existing.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Only DRAFT invoices can be edited. Use a credit note to correct an issued invoice." },
      { status: 409 }
    );
  }

  const lines = bundleLines;
  const operationNature = await resolveOperationNature(tenantId, body.operation_nature, bundleLines);
  // Rounding follows the tenant's currency (millimes vs centimes).
  const settings = await prisma.companySettings.findFirst({
    where: { tenantId },
    select: { currency: true },
  });
  const totals = calculateDocumentTotals({
    lines,
    shippingCost: body.shipping_cost || 0,
    shippingTaxRate: body.shipping_tax_rate ?? 20,
    discountPercent: body.discount_percent || 0,
    discountAmount: body.discount_amount || 0,
    currency: settings?.currency,
  });

  // Only drafts reach this point and drafts never carry timbre — the snapshot
  // is recomputed at issue time. Any client-supplied status is ignored: the
  // invoice stays DRAFT (transitions happen via the issue/mark-paid endpoints).
  const invoice = await prisma.invoice.update({
    where: { tenantId, id: params?.id, status: "DRAFT" },
    data: {
      clientId: body.client_id,
      issueDate: new Date(body.issue_date),
      dueDate: new Date(body.due_date),
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      isCashSale: body.is_cash_sale ?? DEFAULT_IS_CASH_SALE,
      stampDutyExempt: body.stamp_duty_exempt ?? false,
      stampDuty: 0,
      paymentMethod: body.payment_method !== undefined ? body.payment_method || null : undefined,
      deliveryAddress: body.delivery_address !== undefined ? body.delivery_address || null : undefined,
      operationNature,
      vatExemption: body.vat_exemption !== undefined ? body.vat_exemption || null : undefined,
      vatExemptionNote: body.vat_exemption_note !== undefined ? body.vat_exemption_note || null : undefined,
      notes: body.notes || null,
      notesHtml: body.notes_html || null,
      shippingCost: body.shipping_cost || 0,
      shippingTaxRate: body.shipping_tax_rate ?? 20,
      downPaymentPercent: body.down_payment_percent || 0,
      downPaymentAmount: body.down_payment_amount || 0,
      discountPercent: body.discount_percent || 0,
      discountAmount: body.discount_amount || 0,
      // Kept as stored unless the request carries them: the invoice form
      // sends neither, and editing must not unlink the quote or the
      // down-payment nature.
      ...(body.is_down_payment_invoice !== undefined ? { isDownPaymentInvoice: body.is_down_payment_invoice } : {}),
      ...(body.parent_quote_id !== undefined ? { parentQuoteId: body.parent_quote_id || null } : {}),
      // Nested deleteMany + create in the SAME atomic update: a failure can no
      // longer leave the invoice with its lines deleted (audit SALE-3).
      lines: {
        deleteMany: {},
        create: documentLineRows(lines, settings?.currency),
      },
    },
    include: { lines: { orderBy: { position: "asc" } }, client: true, payments: true, ...TAGS_INCLUDE },
  });

  return NextResponse.json(toSnakeCase(flattenTags(invoice)));
});

export const DELETE = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "delete");
  if (denied) return denied;

  const invoice = await prisma.invoice.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, status: true, payments: { select: { id: true }, take: 1 } },
  });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Issued invoices are part of the legal numbering sequence and paid ones have
  // money attached — neither may simply vanish (audit SALE-10).
  if (invoice.status !== "DRAFT" || invoice.payments.length > 0) {
    return NextResponse.json(
      { error: "Only DRAFT invoices without payments can be deleted. Use a credit note to cancel an issued invoice." },
      { status: 409 }
    );
  }

  await prisma.invoice.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
