import { useTranslation } from "react-i18next";
import { Modal, ModalFooter, Button, Select } from "@/components/ui";
import { useRouter } from "@/lib/navigation";
import { formatCurrency, formatDate } from "@/lib/utils";
import { toast } from "@/stores/useToastStore";
import { getApiErrorMessage } from "@/lib/api-adapter";
import { usePaymentMethodOptions } from "@/hooks/usePaymentMethodOptions";
import { useReclassifyOperation, useUnclassifiedOperations } from "../hooks/useReports";
import type { UnclassifiedOperation } from "@/types";

/** The cash journal's label for each kind of operation. */
const KIND_LABEL: Record<UnclassifiedOperation["kind"], string> = {
  payment: "reports:cashJournal.kinds.invoice_payment",
  expense: "reports:cashJournal.kinds.expense",
  supplier_payment: "reports:cashJournal.kinds.supplier_payment",
};

/**
 * Operations recorded with no known method ("Autre"), whatever their date,
 * each with a picker to give it its real one. Choosing saves at once and the
 * line leaves the list: it is then counted in the cash, cheque or bank balance.
 */
export function UnclassifiedOperationsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation(["reports", "common"]);
  const router = useRouter();
  const { data: rows = [], isPending } = useUnclassifiedOperations(open);
  const reclassify = useReclassifyOperation();
  const options = usePaymentMethodOptions({ placeholder: t("reports:cashJournal.reclassify.pick") });

  const pick = async (row: UnclassifiedOperation, method: string) => {
    if (!method) return;
    try {
      await reclassify.mutateAsync({ kind: row.kind, id: row.id, method });
      toast.success(t("reports:cashJournal.reclassify.saved"));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t("common:messages.error")));
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title={t("reports:cashJournal.reclassify.title")} size="lg">
      <div className="space-y-4">
        <p className="text-sm text-(--color-text-secondary)">{t("reports:cashJournal.reclassify.hint")}</p>
        {isPending ? (
          <p className="text-sm text-(--color-text-secondary)">{t("common:messages.loading")}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-(--color-text-secondary) py-6 text-center">
            {t("reports:cashJournal.reclassify.empty")}
          </p>
        ) : (
          <ul className="divide-y divide-(--color-border-primary)">
            {rows.map((row) => (
              <li key={`${row.kind}-${row.id}`} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">
                    {row.link ? (
                      <button
                        type="button"
                        className="hover:underline text-start"
                        onClick={() => router.push(row.link!)}
                      >
                        {row.reference || t(KIND_LABEL[row.kind])}
                      </button>
                    ) : (
                      row.reference || t(KIND_LABEL[row.kind])
                    )}
                  </p>
                  <p className="text-xs text-(--color-text-secondary) truncate">
                    {formatDate(row.date)} · {t(KIND_LABEL[row.kind])}
                    {row.party ? ` · ${row.party}` : ""}
                  </p>
                </div>
                <p
                  className={`text-sm font-mono whitespace-nowrap ${
                    row.amount >= 0 ? "text-success-600 dark:text-success-400" : "text-danger-600 dark:text-danger-400"
                  }`}
                >
                  {formatCurrency(row.amount)}
                </p>
                <div className="sm:w-48">
                  <Select
                    id={`reclassify-${row.id}`}
                    aria-label={t("reports:cashJournal.reclassify.pick")}
                    value=""
                    disabled={reclassify.isPending}
                    onChange={(e) => pick(row, e.target.value)}
                    options={options}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose}>
          {t("common:buttons.close")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
