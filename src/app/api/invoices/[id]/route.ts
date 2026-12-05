import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { calculateDocumentTotals, type TotalsLineInput } from "@/lib/document-totals";
import { documentLineRows } from "@/lib/bundles";
import { normalizeBundleLines } from "@/lib/bundles-server";
import { resolveOperationNature } from "@/lib/operation-nature-server";
import { requirePermission } from "@/lib/permissions-server";
import { flattenTags, TAGS_INCLUDE } from "@/lib/document-tags";
import { validateBody, isValidationError } from "@/lib/validate";
import { rejectInvalidLineVariants } from "@/lib/document-line-variants";
import { updateInvoiceSchema } from "@/lib/validations";

// What the totals need from the lines already stored, for an edit that keeps them.
async function storedTotalsLines(invoiceId: string): Promise<(TotalsLineInput & { product_id: string | null })[]> {
  const rows = await prisma.invoiceLine.findMany({
    where: { invoiceId },
    select: {
      productId: true,
      quantity: true,
      unitPrice: true,
      taxRate: true,
      discountPercent: true,
      isSubtotalLine: true,
      isBundleHeader: true,
    },
  });
  return rows.map((l) => ({
    product_id: l.productId,
    quantity: l.quantity,
    unit_price: Number(l.unitPrice),
    tax_rate: l.taxRate,
    discount_percent: l.discountPercent,
    is_subtotal_line: l.isSubtotalLine,
    is_bundle_header: l.isBundleHeader,
  }));
}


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
      // The series it belongs to, for the "recurring" panel on the invoice.
      recurringInvoice: {
        select: {
          id: true,
          frequency: true,
          interval: true,
          nextRunDate: true,
          status: true,
          autoIssue: true,
          lastError: true,
        },
      },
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
    select: {
      id: true,
      status: true,
      shippingCost: true,
      shippingTaxRate: true,
      discountPercent: true,
      discountAmount: true,
    },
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

  // Only what the request carries is written: a field left out keeps its
  // stored value, and an edit without lines keeps the lines.
  if (
    body.client_id !== undefined &&
    !(await prisma.client.findFirst({ where: { tenantId, id: body.client_id }, select: { id: true } }))
  ) {
    return NextResponse.json({ error: "Client not found" }, { status: 400 });
  }
  const sentLines = body.lines !== undefined ? bundleLines : null;
  const lines = sentLines ?? (await storedTotalsLines(existing.id));
  const shippingCost = body.shipping_cost ?? Number(existing.shippingCost);
  const shippingTaxRate = body.shipping_tax_rate ?? existing.shippingTaxRate;
  const discountPercent = body.discount_percent ?? existing.discountPercent;
  const discountAmount = body.discount_amount ?? Number(existing.discountAmount);
  // The nature is derived from the lines unless chosen; with neither sent, the
  // stored one stands.
  const operationNature =
    body.operation_nature === undefined && !sentLines
      ? undefined
      : await resolveOperationNature(tenantId, body.operation_nature, lines);
  // Rounding follows the tenant's currency (millimes vs centimes).
  const settings = await prisma.companySettings.findFirst({
    where: { tenantId },
    select: { currency: true },
  });
  const totals = calculateDocumentTotals({
    lines,
    shippingCost,
    shippingTaxRate,
    discountPercent,
    discountAmount,
    currency: settings?.currency,
  });

  // Only drafts reach this point and drafts never carry timbre — the snapshot
  // is recomputed at issue time. Any client-supplied status is ignored: the
  // invoice stays DRAFT (transitions happen via the issue/mark-paid endpoints).
  const invoice = await prisma.invoice.update({
    where: { tenantId, id: params?.id, status: "DRAFT" },
    data: {
      clientId: body.client_id,
      issueDate: body.issue_date !== undefined ? new Date(body.issue_date) : undefined,
      dueDate: body.due_date !== undefined ? new Date(body.due_date) : undefined,
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      isCashSale: body.is_cash_sale,
      stampDutyExempt: body.stamp_duty_exempt,
      stampDuty: 0,
      paymentMethod: body.payment_method !== undefined ? body.payment_method || null : undefined,
      deliveryAddress: body.delivery_address !== undefined ? body.delivery_address || null : undefined,
      operationNature,
      vatExemption: body.vat_exemption !== undefined ? body.vat_exemption || null : undefined,
      vatExemptionNote: body.vat_exemption_note !== undefined ? body.vat_exemption_note || null : undefined,
      notes: body.notes !== undefined ? body.notes || null : undefined,
      notesHtml: body.notes_html !== undefined ? body.notes_html || null : undefined,
      shippingCost,
      shippingTaxRate,
      downPaymentPercent: body.down_payment_percent,
      downPaymentAmount: body.down_payment_amount,
      discountPercent,
      discountAmount,
      // Kept as stored unless the request carries them: the invoice form
      // sends neither, and editing must not unlink the quote or the
      // down-payment nature.
      ...(body.is_down_payment_invoice !== undefined ? { isDownPaymentInvoice: body.is_down_payment_invoice } : {}),
      ...(body.parent_quote_id !== undefined ? { parentQuoteId: body.parent_quote_id || null } : {}),
      // Nested deleteMany + create in the SAME atomic update: a failure can no
      // longer leave the invoice with its lines deleted (audit SALE-3).
      ...(sentLines
        ? { lines: { deleteMany: {}, create: documentLineRows(sentLines, settings?.currency) } }
        : {}),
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
