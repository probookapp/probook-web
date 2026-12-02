import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal, ModalFooter, Button, DateInput, Input, FitAmount } from "@/components/ui";
import { formatCurrency, formatDateISO } from "@/lib/utils";
import { toast } from "@/stores/useToastStore";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { useRouter } from "@/lib/navigation";
import type { Invoice } from "@/types";
import { useCreateCreditNote } from "../hooks/useCreditNotes";
import { NUMERIC_CELL } from "@/components/ui";
import { bundleRoles } from "@/lib/bundles";
import { resolveDocumentDiscount } from "@/lib/document-totals";

interface CreateCreditNoteModalProps {
  invoice: Invoice;
  isOpen: boolean;
  onClose: () => void;
}

interface DraftLine {
  product_id: string | null;
  variant_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
}

export function CreateCreditNoteModal({ invoice, isOpen, onClose }: CreateCreditNoteModalProps) {
  const { t } = useTranslation(["invoices", "common"]);
  const router = useRouter();
  const { isDemoMode, showSubscribePrompt } = useDemoMode();
  const createCreditNote = useCreateCreditNote();

  // A pack is refunded through its components, which carry its value: its own
  // line is worth their sum and would refund it twice. Each component says
  // which pack it came in.
  const refundableLines = useMemo(() => {
    const roles = bundleRoles(invoice.lines);
    const packNames = new Map(
      invoice.lines.filter((_, i) => roles[i].role === "header").map((l) => [l.bundle_key, l.description])
    );
    return invoice.lines
      .filter((l, i) => !l.is_subtotal_line && roles[i].role !== "header")
      .map((l) => {
        const pack = l.bundle_key ? packNames.get(l.bundle_key) : undefined;
        return pack ? { ...l, description: `${pack} — ${l.description}` } : l;
      });
  }, [invoice.lines]);

  // What one unit of each line actually cost the client. A line discount (a
  // pack's, for its components) is in the line's own subtotal; the invoice's
  // commercial discount is not — it is a row of its own (src/lib/document-totals)
  // — so it is applied here, the same way the invoice applied it. Refunding at
  // the undiscounted price gave back more than was paid, and a full credit note
  // came out above the invoice's own total, which the server then refused.
  const keptRatio = useMemo(() => {
    const linesSubtotal = refundableLines.reduce((sum, l) => sum + l.subtotal, 0);
    return resolveDocumentDiscount(linesSubtotal, invoice.discount_percent, invoice.discount_amount).keptRatio;
  }, [refundableLines, invoice.discount_percent, invoice.discount_amount]);
  const chargedUnitPrice = (l: (typeof refundableLines)[number]) =>
    l.quantity > 0 ? Math.round(((l.subtotal * keptRatio) / l.quantity) * 1000) / 1000 : l.unit_price;

  const [issueDate, setIssueDate] = useState(formatDateISO(new Date()));
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(false);
  // Quantity to refund per invoice-line id. Every line starts at nothing: a
  // credit note is usually for what came back, and opening at the full
  // quantities meant that typing "1" on the returned line still refunded every
  // other line in full. "Refund everything" is one click away.
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const refundAll = () =>
    setQuantities(Object.fromEntries(refundableLines.map((l) => [l.id, l.quantity])));

  const draftLines: DraftLine[] = refundableLines
    .filter((l) => (quantities[l.id] ?? 0) > 0)
    .map((l) => ({
      product_id: l.product_id,
      // Restocking puts the goods back on the variant they were sold from.
      variant_id: l.variant_id ?? null,
      description: l.description,
      quantity: quantities[l.id] ?? 0,
      unit_price: chargedUnitPrice(l),
      tax_rate: l.tax_rate,
    }));

  const totals = draftLines.reduce(
    (acc, l) => {
      const sub = l.quantity * l.unit_price;
      acc.subtotal += sub;
      acc.tax += sub * (l.tax_rate / 100);
      return acc;
    },
    { subtotal: 0, tax: 0 }
  );
  const total = totals.subtotal + totals.tax;

  const setQty = (id: string, value: number, max: number) => {
    const clamped = Math.max(0, Math.min(value, max));
    setQuantities((prev) => ({ ...prev, [id]: clamped }));
  };

  // Every line opens at nothing to refund.
  const isDirty =
    reason !== "" ||
    restock ||
    issueDate !== formatDateISO(new Date()) ||
    refundableLines.some((l) => (quantities[l.id] ?? 0) !== 0);

  const handleSubmit = async () => {
    if (isDemoMode) {
      showSubscribePrompt();
      return;
    }
    if (draftLines.length === 0) {
      toast.error(t("invoices:creditNotes.noLinesSelected"));
      return;
    }
    try {
      const creditNote = await createCreditNote.mutateAsync({
        client_id: invoice.client_id,
        invoice_id: invoice.id,
        issue_date: issueDate,
        reason: reason || null,
        restock,
        lines: draftLines.map((l) => ({
          product_id: l.product_id,
          variant_id: l.variant_id,
          description: l.description,
          quantity: l.quantity,
          unit_price: l.unit_price,
          tax_rate: l.tax_rate,
        })),
      });
      toast.success(t("invoices:creditNotes.created"));
      onClose();
      router.push(`/invoices/credit-notes/${creditNote.id}`);
    } catch {
      toast.error(t("invoices:creditNotes.createFailed"));
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("invoices:creditNotes.createTitle")} size="xl" isDirty={isDirty}>
      <div className="space-y-4">
        <p className="text-sm text-(--color-text-secondary)">
          {t("invoices:creditNotes.createSubtitle", { number: invoice.invoice_number })}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <DateInput
            label={t("invoices:fields.issueDate")}
            name="credit-note-date"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
          />
          <Input
            label={t("invoices:creditNotes.reason")}
            name="credit-note-reason"
            placeholder={t("invoices:creditNotes.reasonPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        {/* One row per line that re-flows rather than a table that scrolls: in
            a phone-width dialog a 500px table hid the quantity to refund, the
            one thing to fill in, off to the side. From sm up the rows share
            one grid (subgrid), so the amount columns grow to fit the widest
            amount — fixed widths let an amount in the billions spill out. */}
        <div className="border border-(--color-border-primary) rounded-lg divide-y divide-(--color-border-primary) sm:grid sm:grid-cols-[minmax(0,1fr)_auto_6rem_auto]">
          <div className="hidden sm:grid sm:col-span-4 sm:grid-cols-subgrid gap-3 bg-(--color-bg-secondary) px-3 py-2 text-sm font-medium text-(--color-text-secondary) rounded-t-lg">
            <span className="text-start">{t("invoices:lines.description")}</span>
            <span className="text-end">{t("invoices:lines.unitPriceHt")}</span>
            <span className="text-center">{t("invoices:creditNotes.quantityToRefund")}</span>
            <span className="text-end">{t("invoices:lines.totalTtc")}</span>
          </div>
          {refundableLines.map((line) => {
            const qty = quantities[line.id] ?? 0;
            const unit = chargedUnitPrice(line);
            const lineSub = qty * unit;
            const lineTotal = lineSub + lineSub * (line.tax_rate / 100);
            return (
              <div
                key={line.id}
                className="grid grid-cols-[6rem_minmax(0,1fr)] sm:col-span-4 sm:grid-cols-subgrid items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="col-span-2 sm:col-span-1 min-w-0 text-sm wrap-anywhere">{line.description}</span>
                <span className={`hidden sm:block text-sm ${NUMERIC_CELL}`}>{formatCurrency(unit)}</span>
                <label className="block">
                  <span className="sm:hidden block text-xs text-(--color-text-secondary)">
                    {t("invoices:creditNotes.quantityToRefund")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={line.quantity}
                    step="any"
                    inputMode="decimal"
                    value={qty}
                    onChange={(e) => setQty(line.id, Number(e.target.value), line.quantity)}
                    className="w-full h-10 sm:h-8 text-center rounded-md border border-(--color-border-primary) bg-(--color-bg-primary) px-2 text-base sm:text-sm"
                  />
                  <span className="block text-center text-xs text-(--color-text-secondary) mt-0.5">
                    / {line.quantity}
                  </span>
                </label>
                {/* On a phone the column is what is left beside the quantity: an
                    amount in the billions shrinks to fit it (FitAmount) rather
                    than spill. From sm up the column grows to the amount. */}
                <FitAmount className="sm:hidden text-sm font-medium text-end">{formatCurrency(lineTotal)}</FitAmount>
                <span className={`hidden sm:block text-sm font-medium ${NUMERIC_CELL}`}>{formatCurrency(lineTotal)}</span>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {keptRatio < 1 ? (
            <p className="text-xs text-(--color-text-secondary)">{t("invoices:creditNotes.afterDiscount")}</p>
          ) : (
            <span />
          )}
          <Button variant="secondary" size="sm" onClick={refundAll}>
            {t("invoices:creditNotes.refundAll")}
          </Button>
        </div>

        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={restock}
            onChange={(e) => setRestock(e.target.checked)}
            className="h-4 w-4 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
          />
          <span className="text-sm text-(--color-text-primary)">{t("invoices:creditNotes.restock")}</span>
        </label>

        {/* 24rem at most; an amount wider than what its label leaves shrinks
            to fit (FitAmount) — an amount split over two lines reads as two. */}
        <div className="flex justify-end">
          <div className="w-full sm:max-w-sm space-y-2">
            <div className="flex justify-between gap-4 text-sm">
              <span className="shrink-0 text-(--color-text-secondary)">{t("invoices:fields.totalHt")}</span>
              <FitAmount className="flex-1 text-end">{formatCurrency(totals.subtotal)}</FitAmount>
            </div>
            <div className="flex justify-between gap-4 text-sm">
              <span className="shrink-0 text-(--color-text-secondary)">{t("common:labels.vat")}</span>
              <FitAmount className="flex-1 text-end">{formatCurrency(totals.tax)}</FitAmount>
            </div>
            <div className="flex justify-between gap-4 text-base font-bold border-t pt-2">
              <span className="shrink-0">{t("invoices:fields.totalTtc")}</span>
              <FitAmount className="flex-1 text-end">{formatCurrency(total)}</FitAmount>
            </div>
          </div>
        </div>

        <ModalFooter>
          <Button variant="secondary" onClick={onClose}>
            {t("common:buttons.cancel")}
          </Button>
          <Button onClick={handleSubmit} isLoading={createCreditNote.isPending}>
            {t("invoices:creditNotes.create")}
          </Button>
        </ModalFooter>
      </div>
    </Modal>
  );
}
