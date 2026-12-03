import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { calculateDocumentTotals, type TotalsLineInput } from "@/lib/document-totals";
import { documentLineRows } from "@/lib/bundles";
import { normalizeBundleLines } from "@/lib/bundles-server";
import { validateBody, isValidationError } from "@/lib/validate";
import { rejectInvalidLineVariants } from "@/lib/document-line-variants";
import { updateQuoteSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";
import { flattenTags, TAGS_INCLUDE } from "@/lib/document-tags";
import { ownTagIds } from "@/lib/document-tags-server";
import { CONVERTED_INVOICE_INCLUDE } from "@/lib/quote-conversion";

// What the totals need from the lines already stored, for an edit that keeps them.
async function storedTotalsLines(quoteId: string): Promise<TotalsLineInput[]> {
  const rows = await prisma.quoteLine.findMany({
    where: { quoteId },
    select: {
      quantity: true,
      unitPrice: true,
      taxRate: true,
      discountPercent: true,
      isSubtotalLine: true,
      isBundleHeader: true,
    },
  });
  return rows.map((l) => ({
    quantity: l.quantity,
    unit_price: Number(l.unitPrice),
    tax_rate: l.taxRate,
    discount_percent: l.discountPercent,
    is_subtotal_line: l.isSubtotalLine,
    is_bundle_header: l.isBundleHeader,
  }));
}

export const GET = withAuth(async (req, { tenantId, session, params }) => {
  const denied = await requirePermission(session, "quotes", "view");
  if (denied) return denied;
  const quote = await prisma.quote.findFirst({
    where: { tenantId, id: params?.id },
    include: {
      lines: { orderBy: { position: "asc" } },
      client: true,
      ...TAGS_INCLUDE,
      ...CONVERTED_INVOICE_INCLUDE,
      deposits: { orderBy: { paymentDate: "asc" } },
    },
  });
  if (!quote) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(flattenTags(quote)));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "quotes", "edit");
  if (denied) return denied;
  const body = await validateBody(req, updateQuoteSchema);
  if (isValidationError(body)) return body;
  const badVariant = await rejectInvalidLineVariants(tenantId, body.lines ?? []);
  if (badVariant) return badVariant;
  // Packs arrive as a header plus its components; see src/lib/bundles-server.ts.
  const bundleLines = await normalizeBundleLines(tenantId, body.lines ?? [], { priced: true });
  if (bundleLines instanceof NextResponse) return bundleLines;

  // Tenant-scoped existence check BEFORE any write: without it the old code's
  // unscoped line deleteMany let any tenant wipe another tenant's quote lines
  // (audit SEC-3).
  const existing = await prisma.quote.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, shippingCost: true, shippingTaxRate: true, discountPercent: true, discountAmount: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (
    body.client_id !== undefined &&
    !(await prisma.client.findFirst({ where: { tenantId, id: body.client_id }, select: { id: true } }))
  ) {
    return NextResponse.json({ error: "Client not found" }, { status: 400 });
  }

  // Only what the request carries is written: a field left out keeps its
  // stored value, and an edit without lines keeps the lines.
  const sentLines = body.lines !== undefined ? bundleLines : null;
  const shippingCost = body.shipping_cost ?? Number(existing.shippingCost);
  const shippingTaxRate = body.shipping_tax_rate ?? existing.shippingTaxRate;
  const discountPercent = body.discount_percent ?? existing.discountPercent;
  const discountAmount = body.discount_amount ?? Number(existing.discountAmount);
  // Rounding follows the tenant's currency (millimes vs centimes).
  const settings = await prisma.companySettings.findFirst({
    where: { tenantId },
    select: { currency: true },
  });
  const totals = calculateDocumentTotals({
    lines: sentLines ?? (await storedTotalsLines(existing.id)),
    shippingCost,
    shippingTaxRate,
    discountPercent,
    discountAmount,
    currency: settings?.currency,
  });

  // Absent means "leave the labels alone" (an older client, an offline replay
  // written before tags existed); an empty array means "remove them all".
  const tagIds =
    body.tag_ids === undefined ? null : await ownTagIds(tenantId, body.tag_ids);

  const quote = await prisma.quote.update({
    where: { tenantId, id: params?.id },
    data: {
      clientId: body.client_id,
      status: body.status,
      issueDate: body.issue_date !== undefined ? new Date(body.issue_date) : undefined,
      validityDate: body.validity_date !== undefined ? new Date(body.validity_date) : undefined,
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      notes: body.notes !== undefined ? body.notes || null : undefined,
      notesHtml: body.notes_html !== undefined ? body.notes_html || null : undefined,
      shippingCost,
      shippingTaxRate,
      downPaymentPercent: body.down_payment_percent,
      downPaymentAmount: body.down_payment_amount,
      discountPercent,
      discountAmount,
      ...(tagIds === null
        ? {}
        : { tags: { deleteMany: {}, create: tagIds.map((tagId) => ({ tagId })) } }),
      // Nested deleteMany + create in the SAME atomic update: a failure can no
      // longer leave the quote with its lines deleted (audit SALE-3).
      ...(sentLines
        ? { lines: { deleteMany: {}, create: documentLineRows(sentLines, settings?.currency) } }
        : {}),
    },
    include: { lines: { orderBy: { position: "asc" } }, client: true, ...TAGS_INCLUDE },
  });

  return NextResponse.json(toSnakeCase(flattenTags(quote)));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "quotes", "delete");
  if (denied) return denied;
  // Money the client paid on it would be left belonging to nothing.
  const deposits = await prisma.payment.count({ where: { tenantId, quoteId: params?.id, invoiceId: null } });
  if (deposits > 0) {
    return NextResponse.json(
      { error: "This quote has deposits: remove them first", code: "QUOTE_HAS_DEPOSITS" },
      { status: 409 }
    );
  }
  await prisma.quote.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
