import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button, DateInput, Input, Modal, ModalFooter, Select, Textarea } from "@/components/ui";
import { formatCurrency, formatDateISO } from "@/lib/utils";
import { STAFF_REPAYMENT_METHODS, WAGE_DEDUCTION, paymentMethodLabelKey } from "@/lib/payment-methods";
import { useCreateStaffRepayment } from "../hooks/usePosSessions";
import type { StaffBalance } from "@/types";

/** The label of a repayment method: a wage deduction, or a payment method. */
export function staffMethodLabel(method: string | null, t: TFunction, tCommon: TFunction): string {
  return method === WAGE_DEDUCTION ? t("pos:staff.wageDeduction") : tCommon(`common:${paymentMethodLabelKey(method)}`);
}

/** An employee paying back what they owe: in money, or held back from wages. */
export function StaffRepaymentModal({ employee, onClose }: { employee: StaffBalance; onClose: () => void }) {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const create = useCreateStaffRepayment();
  const [amount, setAmount] = useState(String(employee.balance));
  const [date, setDate] = useState(formatDateISO(new Date()));
  const [method, setMethod] = useState<string>("especes");
  const [notes, setNotes] = useState("");

  const value = Number(amount);
  const tooMuch = value > employee.balance + 0.0005;
  const valid = value > 0 && !tooMuch && !!date;

  const submit = async () => {
    if (!valid) return;
    try {
      await create.mutateAsync({ user_id: employee.user_id, amount: value, date, method, notes: notes.trim() || null });
      onClose();
    } catch {
      // Toasted by the mutation.
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={t("staff.repaymentTitle", { name: employee.name })} size="md">
      <div className="space-y-4">
        <p className="text-(--color-text-secondary) wrap-anywhere">
          {t("staff.owes", { amount: formatCurrency(employee.balance) })}
        </p>
        <Input
          id="staff-repayment-amount"
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          label={t("history.amount")}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={tooMuch ? t("history.errors.MORE_THAN_OWED") : undefined}
        />
        <DateInput id="staff-repayment-date" label={t("staff.date")} value={date} onChange={(e) => setDate(e.target.value)} />
        <Select
          id="staff-repayment-method"
          label={t("staff.method")}
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          options={STAFF_REPAYMENT_METHODS.map((m) => ({ value: m, label: staffMethodLabel(m, t, tCommon) }))}
        />
        {method === WAGE_DEDUCTION && (
          <p className="text-sm text-(--color-text-secondary)">{t("staff.wageDeductionHint")}</p>
        )}
        <Textarea
          id="staff-repayment-notes"
          label={t("staff.notes")}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          maxLength={500}
        />
      </div>
      <ModalFooter className="mt-6">
        <Button variant="secondary" onClick={onClose}>
          {tCommon("buttons.cancel")}
        </Button>
        <Button onClick={submit} disabled={!valid} isLoading={create.isPending}>
          {t("staff.saveRepayment")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
