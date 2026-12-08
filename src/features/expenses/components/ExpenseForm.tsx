import { useMemo } from "react";
import { Controller, useForm, type Resolver } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, DateInput, Input, Select, Textarea, ModalFooter, useModalDirty } from "@/components/ui";
import { resolvePaymentMethod } from "@/lib/payment-methods";
import { usePaymentMethodOptions } from "@/hooks/usePaymentMethodOptions";
import { useCompanySettings } from "@/features/settings/hooks/useSettings";
import { createExpenseSchema, type ExpenseFormData } from "../schemas/expenseSchema";
import { formatDateISO, toDateInput } from "@/lib/utils";
import { expenseCategoryApi } from "@/lib/api";
import { EXPENSE_CATEGORY_SUGGESTIONS } from "@/lib/expense-categories";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { DEMO_EXPENSE_CATEGORIES } from "@/lib/demo-data";
import type { Expense } from "@/types";

interface ExpenseFormProps {
  expense?: Expense;
  onSubmit: (data: ExpenseFormData) => void;
  onCancel: () => void;
  isLoading?: boolean;
}

export function ExpenseForm({ expense, onSubmit, onCancel, isLoading }: ExpenseFormProps) {
  const { t } = useTranslation("expenses");
  const { t: tCommon } = useTranslation("common");
  const { isDemoMode } = useDemoMode();
  const expenseSchema = createExpenseSchema(t);
  const { data: settings } = useCompanySettings();
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm<ExpenseFormData>({
    resolver: zodResolver(expenseSchema) as Resolver<ExpenseFormData>,
    defaultValues: {
      name: expense?.name ?? "",
      amount: expense?.amount ?? 0,
      // The API sends a full timestamp; the date field holds YYYY-MM-DD.
      date: toDateInput(expense?.date) || formatDateISO(new Date()),
      notes: expense?.notes ?? "",
      category_name: expense?.category?.name ?? "",
      // A new expense starts on the business's usual method (cash unless the
      // settings say otherwise). An older one keeps "not specified" until
      // someone says.
      payment_method: expense ? expense.payment_method ?? "" : resolvePaymentMethod(settings?.default_payment_method),
    },
  });

  // No "autre" for a new choice: no treasury balance would count it. An old
  // expense that says "autre" keeps it listed until someone corrects it.
  const paymentMethodOptions = usePaymentMethodOptions({ current: expense?.payment_method });
  const methodOptions = [
    ...(expense && !expense.payment_method ? [{ value: "", label: t("fields.paymentMethodUnknown") }] : []),
    ...paymentMethodOptions,
  ];

  const { data: categories } = useQuery({
    queryKey: ["expense-categories", { demo: isDemoMode }],
    queryFn: isDemoMode ? () => DEMO_EXPENSE_CATEGORIES : () => expenseCategoryApi.getAll(),
    staleTime: isDemoMode ? Infinity : undefined,
  });

  // The headings this tenant already uses come first; the translated suggestions
  // fill in the rest, so a brand-new account is not offered an empty list.
  const options = useMemo(() => {
    const used = (categories ?? []).map((c) => c.name);
    const usedLower = new Set(used.map((n) => n.toLowerCase()));
    const suggested = EXPENSE_CATEGORY_SUGGESTIONS.map((key) => t(`suggestions.${key}`)).filter(
      (label) => !usedLower.has(label.toLowerCase())
    );
    return [...used, ...suggested];
  }, [categories, t]);

  // Inside a modal, a stray click on the backdrop must not throw the input away.
  useModalDirty(isDirty);

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Input
          label={t("fields.nameRequired")}
          autoComplete="off"
          {...register("name")}
          error={errors.name?.message}
        />
        <Input
          label={t("fields.amountRequired")}
          type="number"
          step="0.01"
          autoComplete="off"
          {...register("amount")}
          error={errors.amount?.message}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Controller
          name="date"
          control={control}
          render={({ field }) => (
            <DateInput
              label={t("fields.dateRequired")}
              name={field.name}
              ref={field.ref}
              value={field.value ?? ""}
              onChange={(e) => field.onChange(e.target.value)}
              onBlur={field.onBlur}
              autoComplete="off"
              error={errors.date?.message}
            />
          )}
        />
        {/* A datalist rather than a select: picking a known heading and typing a
            new one are the same gesture, and a new one is created on save. */}
        <div>
          <Input
            label={t("fields.category")}
            list="expense-category-options"
            autoComplete="off"
            placeholder={t("fields.categoryPlaceholder")}
            {...register("category_name")}
            error={errors.category_name?.message}
          />
          <datalist id="expense-category-options">
            {options.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("fields.categoryHint")}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Select
          label={t("fields.paymentMethod")}
          options={methodOptions}
          {...register("payment_method")}
          error={errors.payment_method?.message}
        />
      </div>

      <Textarea
        label={t("fields.notes")}
        autoComplete="off"
        {...register("notes")}
        error={errors.notes?.message}
      />

      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {tCommon("buttons.cancel")}
        </Button>
        <Button type="submit" isLoading={isLoading}>
          {expense ? tCommon("buttons.save") : tCommon("buttons.create")}
        </Button>
      </ModalFooter>
    </form>
  );
}
