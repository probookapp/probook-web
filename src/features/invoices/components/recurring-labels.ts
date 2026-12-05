import { useTranslation } from "react-i18next";
import type { RecurringFrequency } from "@/types";

/**
 * "Mensuelle" for every month, "Tous les 2 mois" otherwise. The number is
 * passed as `n`, not `count`: the phrase is a fixed pattern per frequency and
 * needs no plural forms (Arabic has six).
 */
export function useRecurringRhythmLabel() {
  const { t } = useTranslation("invoices");
  return (frequency: RecurringFrequency, interval: number) =>
    interval <= 1
      ? t(`invoices:recurring.frequencies.${frequency}`)
      : t(`invoices:recurring.every.${frequency}`, { n: interval });
}
