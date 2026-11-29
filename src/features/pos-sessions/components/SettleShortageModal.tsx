import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, Modal, ModalFooter, Select, Textarea } from "@/components/ui";
import { expenseCategoryApi } from "@/lib/api";
import { formatCurrency } from "@/lib/utils";
import { useUsers } from "@/features/settings/hooks/useUsers";
import { useSettleShortage } from "../hooks/usePosSessions";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
  shortage: number;
  registerName: string;
  /** The cashier of the session: the employee offered first. */
  cashierId: string;
  /** The day it closed, already formatted, for the expense's default name. */
  closedOn: string;
}

/**
 * The owner's answer to "the drawer is short": the business takes the loss
 * (an expense paid in cash), or an employee owes it back.
 */
export function SettleShortageModal({ isOpen, onClose, sessionId, shortage, registerName, cashierId, closedOn }: Props) {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const settle = useSettleShortage(sessionId);
  const [mode, setMode] = useState<"expense" | "staff">("staff");
  const [name, setName] = useState(() => t("history.settle.defaultExpenseName", { register: registerName, date: closedOn }));
  const [category, setCategory] = useState("");
  const [userId, setUserId] = useState(cashierId);
  const [reason, setReason] = useState("");

  const { data: users } = useUsers();
  const { data: categories } = useQuery({
    queryKey: ["expense-categories", { demo: false }],
    queryFn: () => expenseCategoryApi.getAll(),
    enabled: isOpen && mode === "expense",
  });

  const employeeOptions = (users ?? [])
    .filter((u) => u.is_active || u.id === cashierId)
    .map((u) => ({ value: u.id, label: u.display_name || u.username }));

  const canSubmit = mode === "expense" ? name.trim().length > 0 : !!userId;

  const submit = async () => {
    if (!canSubmit) return;
    try {
      await settle.mutateAsync(
        mode === "expense"
          ? { mode, name: name.trim(), category_name: category.trim() || null }
          : { mode, user_id: userId, reason: reason.trim() || null }
      );
      onClose();
    } catch {
      // Toasted by the mutation.
    }
  };

  const choice = (value: "expense" | "staff", title: string, hint: string) => (
    <label
      className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${
        mode === value ? "border-primary-500 bg-primary-50 dark:bg-primary-950" : "border-(--color-border-primary)"
      }`}
    >
      <input
        type="radio"
        name="shortage-mode"
        value={value}
        aria-label={title}
        checked={mode === value}
        onChange={() => setMode(value)}
        className="mt-1"
      />
      <span className="min-w-0">
        <span className="block font-medium text-(--color-text-primary)">{title}</span>
        <span className="block text-sm text-(--color-text-secondary)">{hint}</span>
      </span>
    </label>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("history.settle.title")} size="md">
      <div className="space-y-4">
        <p className="text-(--color-text-secondary) wrap-anywhere">
          {t("history.settle.intro", { amount: formatCurrency(shortage) })}
        </p>
        <div className="grid gap-3">
          {choice("staff", t("history.settle.staffTitle"), t("history.settle.staffHint"))}
          {choice("expense", t("history.settle.expenseTitle"), t("history.settle.expenseHint"))}
        </div>

        {mode === "staff" ? (
          <div className="space-y-4">
            <Select
              id="shortage-employee"
              label={t("history.settle.employee")}
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              options={employeeOptions}
            />
            <Textarea
              id="shortage-reason"
              label={t("history.settle.reason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <Input
              id="shortage-expense-name"
              label={t("history.settle.expenseName")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
            />
            <div>
              <Input
                id="shortage-expense-category"
                label={t("history.settle.category")}
                list="shortage-category-options"
                autoComplete="off"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              <datalist id="shortage-category-options">
                {(categories ?? []).map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </div>
          </div>
        )}
      </div>
      <ModalFooter className="mt-6">
        <Button variant="secondary" onClick={onClose}>
          {tCommon("buttons.cancel")}
        </Button>
        <Button onClick={submit} disabled={!canSubmit} isLoading={settle.isPending}>
          {mode === "expense" ? t("history.settle.confirmExpense") : t("history.settle.confirmStaff")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
