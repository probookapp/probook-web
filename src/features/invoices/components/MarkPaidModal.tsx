import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal, Select } from "@/components/ui";
import { useCompanySettings } from "@/features/settings/hooks/useSettings";
import { resolvePaymentMethod } from "@/lib/payment-methods";
import { usePaymentMethodOptions } from "@/hooks/usePaymentMethodOptions";
import type { Invoice } from "@/types";

interface MarkPaidModalProps {
  /** The invoice being settled; null keeps the modal closed. */
  invoice: Pick<Invoice, "id" | "payment_method"> & {
    client?: { default_payment_method?: string | null } | null;
  } | null;
  onClose: () => void;
  onConfirm: (paymentMethod: string) => void;
  isLoading?: boolean;
}

/**
 * "Mark as paid" records the balance as one payment, so it has to say how
 * that money came in. It starts on the invoice's own mention, then how the
 * client usually pays, then the business's habit — and can be changed for
 * this one payment. Without it the payment was filed as "autre" and never
 * reached a treasury balance.
 */
export function MarkPaidModal({ invoice, onClose, onConfirm, isLoading }: MarkPaidModalProps) {
  const { t } = useTranslation(["invoices", "common"]);
  return (
    <Modal isOpen={!!invoice} onClose={onClose} title={t("invoices:actions.markAsPaid")} size="sm">
      {invoice && (
        // Keyed so each invoice opens on its own default, not the last one picked.
        <MarkPaidBody key={invoice.id} invoice={invoice} onClose={onClose} onConfirm={onConfirm} isLoading={isLoading} />
      )}
    </Modal>
  );
}

function MarkPaidBody({
  invoice,
  onClose,
  onConfirm,
  isLoading,
}: Omit<MarkPaidModalProps, "invoice"> & { invoice: NonNullable<MarkPaidModalProps["invoice"]> }) {
  const { t } = useTranslation(["invoices", "common"]);
  const { data: settings } = useCompanySettings();
  const options = usePaymentMethodOptions();
  const [method, setMethod] = useState<string | null>(null);
  // Derived until the user picks: the settings may land after the modal opens.
  const shown =
    method ??
    resolvePaymentMethod(invoice.payment_method, invoice.client?.default_payment_method, settings?.default_payment_method);

  return (
    <>
      <p className="text-(--color-text-secondary) mb-4 wrap-anywhere">{t("invoices:confirmMarkPaid")}</p>
      <div className="mb-6">
        <Select
          label={t("invoices:markPaid.method")}
          options={options}
          value={shown}
          onChange={(e) => setMethod(e.target.value)}
        />
        <p className="mt-1 text-xs text-(--color-text-secondary)">{t("invoices:markPaid.methodHint")}</p>
      </div>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>
          {t("common:buttons.cancel")}
        </Button>
        <Button onClick={() => onConfirm(shown)} isLoading={isLoading}>
          {t("common:buttons.confirm")}
        </Button>
      </div>
    </>
  );
}
