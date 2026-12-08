/**
 * Every sale of a period, read once and the same way for every sales report.
 *
 * The revenue, per-client, per-product and margin reports each used to read
 * their own slice: invoices only in some, invoices and till tickets in others;
 * credit notes taken off in the VAT summary and nowhere else; the document
 * discount applied to the totals but not to the lines. The same sale then
 * showed in one tab and not the next. They now all read this list:
 *
 *  - issued invoices (ISSUED or PAID — a draft is not a sale yet), by issue date;
 *  - till tickets that were not cancelled, by the local day they were rung up,
 *    unless the ticket was turned into an invoice (it is counted there);
 *  - issued credit notes, by their own date, as negative sales.
 *
 * Amounts are pre-tax (`ht`) and tax-included (`ttc`) after every discount.
 * Each line carries its cost: the purchase price frozen on the sale; a credit
 * note gives that cost back only when the goods came back to the shelf.
 */
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { resolveDocumentDiscount } from "@/lib/document-totals";
import type { ReportRange } from "@/lib/report-range";

export type SaleKind = "invoice" | "pos" | "credit_note";

export interface SaleLine {
  /** Product id, or the description when the line names no product. */
  key: string;
  name: string;
  quantity: number;
  ht: number;
  ttc: number;
  cost: number;
}

export interface SaleDoc {
  kind: SaleKind;
  id: string;
  number: string;
  /** YYYY-MM-DD, the day the sale (or the credit) counts on. */
  date: string;
  clientId: string | null;
  clientName: string | null;
  ht: number;
  ttc: number;
  cost: number;
  lines: SaleLine[];
  /** A credit note issued at the till, refunding a ticket. */
  tillRefund?: boolean;
}

type Dec = Parameters<typeof num>[0];

interface RawLine {
  productId: string | null;
  name: string;
  quantity: number;
  subtotal: Dec;
  total: Dec;
  costPriceSnapshot: Dec;
  isSubtotalLine?: boolean | null;
  isBundleHeader?: boolean | null;
  bundleKey?: string | null;
}

/**
 * A document's lines as sold: a pack reads as the pack (its header carries the
 * revenue, its components the cost), presentation rows drop out, and every
 * amount is scaled by the share the document discount left.
 */
export function saleLines(lines: RawLine[], ratio: number): SaleLine[] {
  const packCost = new Map<string, number>();
  for (const l of lines) {
    if (!l.bundleKey || l.isBundleHeader) continue;
    packCost.set(l.bundleKey, (packCost.get(l.bundleKey) ?? 0) + l.quantity * num(l.costPriceSnapshot));
  }
  const out: SaleLine[] = [];
  for (const l of lines) {
    if (l.isSubtotalLine) continue;
    if (l.bundleKey && !l.isBundleHeader) continue;
    out.push({
      key: l.productId || l.name,
      name: l.name,
      quantity: l.quantity,
      ht: num(l.subtotal) * ratio,
      ttc: num(l.total) * ratio,
      cost: l.isBundleHeader ? (packCost.get(l.bundleKey ?? "") ?? 0) : l.quantity * num(l.costPriceSnapshot),
    });
  }
  return out;
}

const sum = (lines: SaleLine[], k: "cost") => lines.reduce((s, l) => s + l[k], 0);

export async function loadSales(
  tenantId: string,
  range: ReportRange,
  opts: { currency?: string | null; kinds?: SaleKind[] } = {}
): Promise<SaleDoc[]> {
  const kinds = new Set(opts.kinds ?? ["invoice", "pos", "credit_note"]);
  // The currency decides the rounding step when re-deriving a discount.
  const currency =
    opts.currency !== undefined
      ? opts.currency
      : (await prisma.companySettings.findFirst({ where: { tenantId }, select: { currency: true } }))?.currency;
  const [invoices, tickets, creditNotes] = await Promise.all([
    kinds.has("invoice")
      ? prisma.invoice.findMany({
          where: { tenantId, status: { in: ["PAID", "ISSUED"] }, issueDate: range.dates },
          select: {
            id: true,
            invoiceNumber: true,
            issueDate: true,
            clientId: true,
            subtotal: true,
            total: true,
            discountPercent: true,
            discountAmount: true,
            client: { select: { name: true } },
            lines: {
              select: {
                productId: true,
                description: true,
                quantity: true,
                subtotal: true,
                total: true,
                costPriceSnapshot: true,
                isSubtotalLine: true,
                isBundleHeader: true,
                bundleKey: true,
                product: { select: { designation: true } },
              },
            },
          },
        })
      : [],
    kinds.has("pos")
      ? prisma.posTransaction.findMany({
          // A ticket turned into an invoice is counted with that invoice.
          where: { tenantId, status: { not: "CANCELLED" }, invoiceId: null, transactionDate: range.instants },
          select: {
            id: true,
            ticketNumber: true,
            transactionDate: true,
            clientId: true,
            subtotal: true,
            taxAmount: true,
            total: true,
            finalAmount: true,
            client: { select: { name: true } },
            lines: {
              select: {
                productId: true,
                designation: true,
                quantity: true,
                subtotal: true,
                total: true,
                costPriceSnapshot: true,
                isBundleHeader: true,
                bundleKey: true,
                product: { select: { designation: true } },
              },
            },
          },
        })
      : [],
    kinds.has("credit_note")
      ? prisma.creditNote.findMany({
          where: { tenantId, status: "ISSUED", issueDate: range.dates },
          select: {
            id: true,
            creditNoteNumber: true,
            issueDate: true,
            clientId: true,
            subtotal: true,
            total: true,
            restocked: true,
            posTransactionId: true,
            client: { select: { name: true } },
            lines: { select: { productId: true, description: true, quantity: true, subtotal: true, total: true } },
            // The cost a returned article carried when it was sold.
            invoice: { select: { lines: { select: { productId: true, costPriceSnapshot: true } } } },
            posTransaction: { select: { lines: { select: { productId: true, costPriceSnapshot: true } } } },
          },
        })
      : [],
  ]);

  const docs: SaleDoc[] = [];

  for (const inv of invoices) {
    const linesSubtotal = inv.lines.reduce(
      (s, l) => (l.isSubtotalLine || l.isBundleHeader ? s : s + num(l.subtotal)),
      0
    );
    const { keptRatio } = resolveDocumentDiscount(
      linesSubtotal,
      inv.discountPercent,
      num(inv.discountAmount),
      currency
    );
    const lines = saleLines(
      inv.lines.map((l) => ({ ...l, name: l.product?.designation || l.description })),
      keptRatio
    );
    docs.push({
      kind: "invoice",
      id: inv.id,
      number: inv.invoiceNumber,
      date: inv.issueDate.toISOString().slice(0, 10),
      clientId: inv.clientId,
      clientName: inv.client.name,
      // The document's own totals: they include shipping, which no line does.
      ht: num(inv.subtotal),
      ttc: num(inv.total),
      cost: sum(lines, "cost"),
      lines,
    });
  }

  for (const tx of tickets) {
    // The ticket-level discount is not on the lines: scale them by what was taken.
    const total = num(tx.total);
    const ratio = total > 0 ? num(tx.finalAmount) / total : 1;
    const lines = saleLines(
      tx.lines.map((l) => ({ ...l, name: l.product?.designation || l.designation })),
      ratio
    );
    docs.push({
      kind: "pos",
      id: tx.id,
      number: tx.ticketNumber,
      date: range.day(tx.transactionDate),
      clientId: tx.clientId,
      clientName: tx.client?.name ?? null,
      ht: num(tx.subtotal) * ratio,
      ttc: num(tx.finalAmount),
      cost: sum(lines, "cost"),
      lines,
    });
  }

  for (const cn of creditNotes) {
    const soldCost = new Map<string, number>();
    for (const l of [...(cn.invoice?.lines ?? []), ...(cn.posTransaction?.lines ?? [])]) {
      if (l.productId && !soldCost.has(l.productId)) soldCost.set(l.productId, num(l.costPriceSnapshot));
    }
    const lines: SaleLine[] = cn.lines.map((l) => ({
      key: l.productId || l.description,
      name: l.description,
      quantity: -l.quantity,
      ht: -num(l.subtotal),
      ttc: -num(l.total),
      // Goods back on the shelf were not given away after all; otherwise the
      // cost stays spent.
      cost: cn.restocked && l.productId ? -l.quantity * (soldCost.get(l.productId) ?? 0) : 0,
    }));
    docs.push({
      kind: "credit_note",
      id: cn.id,
      number: cn.creditNoteNumber,
      date: cn.issueDate.toISOString().slice(0, 10),
      clientId: cn.clientId,
      clientName: cn.client.name,
      ht: -num(cn.subtotal),
      ttc: -num(cn.total),
      cost: sum(lines, "cost"),
      lines,
      tillRefund: !!cn.posTransactionId,
    });
  }

  return docs;
}
