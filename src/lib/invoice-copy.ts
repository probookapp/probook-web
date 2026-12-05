import type { Invoice, InvoiceLine } from "@/generated/prisma/client";

/**
 * What a new invoice takes from an existing one: everything the client is
 * billed for, nothing that belongs to the original's life (its number, dates,
 * status, signature, payments, deposits, the quote it came from).
 *
 * Shared by "duplicate" and by recurring schedules, which make each new
 * invoice from the last one of their series, so a field added to invoices is
 * carried over by both or by neither. Each omission this replaced was a bug:
 * the discount (totals that no longer rebuilt from the lines), the cash flag
 * and payment method (a lost droit de timbre and a missing legal mention).
 */
export function invoiceCopyData(original: Invoice & { lines: InvoiceLine[] }) {
  return {
    clientId: original.clientId,
    subtotal: original.subtotal,
    taxAmount: original.taxAmount,
    total: original.total,
    notes: original.notes,
    notesHtml: original.notesHtml,
    shippingCost: original.shippingCost,
    shippingTaxRate: original.shippingTaxRate,
    downPaymentPercent: original.downPaymentPercent,
    downPaymentAmount: original.downPaymentAmount,
    // Without these the copy carries the original's discounted subtotal and
    // total while claiming no discount, so it no longer reconstructs from its
    // own lines (see src/lib/document-totals.ts).
    discountPercent: original.discountPercent,
    discountAmount: original.discountAmount,
    // How it is settled carries over too. Left out, the copy fell back to the
    // column default (not cash), so a cash invoice's copy silently lost its
    // droit de timbre, and its payment method, a mandatory mention in Algeria.
    isCashSale: original.isCashSale,
    stampDutyExempt: original.stampDutyExempt,
    paymentMethod: original.paymentMethod,
    deliveryAddress: original.deliveryAddress,
    operationNature: original.operationNature,
    vatExemption: original.vatExemption,
    vatExemptionNote: original.vatExemptionNote,
    lines: {
      create: [...original.lines]
        .sort((a, b) => a.position - b.position)
        .map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          description: line.description,
          descriptionHtml: line.descriptionHtml,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxRate: line.taxRate,
          subtotal: line.subtotal,
          taxAmount: line.taxAmount,
          total: line.total,
          position: line.position,
          groupName: line.groupName,
          discountPercent: line.discountPercent,
          isSubtotalLine: line.isSubtotalLine,
          isBundleHeader: line.isBundleHeader,
          bundleKey: line.bundleKey,
        })),
    },
  };
}

/** The invoice number a counter value prints as. */
export function formatInvoiceNumber(prefix: string | null | undefined, counter: number): string {
  return `${prefix ?? "INV-"}${String(counter).padStart(5, "0")}`;
}
