import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal, ModalFooter, Button, DateInput, Input, Select } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { toast } from "@/stores/useToastStore";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { apiErrorCode } from "@/lib/api-adapter";
import {
  RECURRING_FREQUENCIES,
  MAX_RECURRING_INTERVAL,
  isoDay,
  nextRunDate,
  suggestedNextDate,
  utcDay,
  utcToday,
  type RecurringFrequency,
} from "@/lib/recurring-schedule";
import type { Invoice, RecurringInvoice } from "@/types";
import { useCreateRecurringInvoice, useUpdateRecurringInvoice } from "../hooks/useRecurringInvoices";

type EndMode = "never" | "date" | "count";

const KNOWN_ERRORS = ["DATE_IN_PAST", "END_BEFORE_START", "ALREADY_RECURRING", "DOWN_PAYMENT"] as const;

/** How many coming dates the form previews. */
const PREVIEW_COUNT = 3;

interface RecurringInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Making this invoice recurring… */
  invoice?: Invoice;
  /** …or editing this schedule. */
  schedule?: RecurringInvoice;
}

/**
 * Make an invoice recurring, or change an existing series.
 *
 * A short action on a document, so a modal (see the pages-vs-modals rule):
 * the invoice itself stays on its own page. The coming dates are previewed
 * with the same calendar code the server runs, so what the form shows is what
 * the nightly job will do.
 */
export function RecurringInvoiceModal({ isOpen, onClose, invoice, schedule }: RecurringInvoiceModalProps) {
  const { t } = useTranslation(["invoices", "common"]);
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={schedule ? t("invoices:recurring.editTitle") : t("invoices:recurring.createTitle")}
      size="md"
    >
      {/* Mounted only while open, so each opening starts from fresh values. */}
      {isOpen && <RecurringInvoiceForm onClose={onClose} invoice={invoice} schedule={schedule} />}
    </Modal>
  );
}

function RecurringInvoiceForm({ onClose, invoice, schedule }: Omit<RecurringInvoiceModalProps, "isOpen">) {
  const { t } = useTranslation(["invoices", "common"]);
  const { isDemoMode, showSubscribePrompt } = useDemoMode();
  const createSchedule = useCreateRecurringInvoice();
  const updateSchedule = useUpdateRecurringInvoice();

  const today = useMemo(() => utcToday(), []);
  const [frequency, setFrequency] = useState<RecurringFrequency>(schedule?.frequency ?? "MONTHLY");
  const [interval, setIntervalValue] = useState(String(schedule?.interval ?? 1));
  const intervalNumber = Math.min(MAX_RECURRING_INTERVAL, Math.max(1, Math.trunc(Number(interval)) || 1));

  const proposedDate = (f: RecurringFrequency, n: number) =>
    isoDay(invoice ? suggestedNextDate(utcDay(invoice.issue_date), f, n, today) : today);
  // A paused or ended series may hold a date that has passed: the form starts
  // from today instead, since the server refuses a next date in the past.
  const [nextDate, setNextDate] = useState(() => {
    if (!schedule) return proposedDate(frequency, intervalNumber);
    const stored = schedule.next_run_date?.slice(0, 10);
    return stored && stored >= isoDay(today) ? stored : isoDay(today);
  });
  // Once the user picks a date, a change of rhythm no longer moves it.
  const [nextDateTouched, setNextDateTouched] = useState(!!schedule);

  const [endMode, setEndMode] = useState<EndMode>(
    schedule?.end_date ? "date" : schedule?.max_occurrences ? "count" : "never"
  );
  const [endDate, setEndDate] = useState(schedule?.end_date?.slice(0, 10) ?? "");
  const [maxOccurrences, setMaxOccurrences] = useState(String(schedule?.max_occurrences ?? 12));
  const [autoIssue, setAutoIssue] = useState(schedule?.auto_issue ?? false);

  const changeRhythm = (f: RecurringFrequency, n: number) => {
    if (!nextDateTouched && invoice) setNextDate(proposedDate(f, n));
  };

  const maxNumber = Math.max(1, Math.trunc(Number(maxOccurrences)) || 1);
  const preview = useMemo(() => {
    if (!nextDate) return [];
    const anchor = utcDay(nextDate);
    const generated = schedule?.generated_count ?? 0;
    const dates: Date[] = [];
    for (let k = 0; k < PREVIEW_COUNT; k++) {
      const date = nextRunDate({
        frequency,
        interval: intervalNumber,
        anchorDate: anchor,
        anchorCount: generated,
        generatedCount: generated + k,
        endDate: endMode === "date" && endDate ? utcDay(endDate) : null,
        maxOccurrences: endMode === "count" ? maxNumber : null,
      });
      if (!date) break;
      dates.push(date);
    }
    return dates;
  }, [nextDate, frequency, intervalNumber, endMode, endDate, maxNumber, schedule]);

  const isPending = createSchedule.isPending || updateSchedule.isPending;

  const handleSubmit = async () => {
    if (isDemoMode) {
      showSubscribePrompt();
      return;
    }
    const rhythm = {
      frequency,
      interval: intervalNumber,
      next_run_date: nextDate,
      end_date: endMode === "date" && endDate ? endDate : null,
      max_occurrences: endMode === "count" ? maxNumber : null,
      auto_issue: autoIssue,
    };
    try {
      if (schedule) {
        await updateSchedule.mutateAsync({ id: schedule.id, input: rhythm });
        toast.success(t("invoices:recurring.saved"));
      } else if (invoice) {
        await createSchedule.mutateAsync({ ...rhythm, invoice_id: invoice.id });
        toast.success(t("invoices:recurring.created"));
      }
      onClose();
    } catch (err) {
      const code = apiErrorCode(err);
      const known = KNOWN_ERRORS.find((c) => c === code);
      toast.error(known ? t(`invoices:recurring.errors.${known}`) : t("invoices:recurring.failed"));
    }
  };

  const todayIso = isoDay(today);

  return (
    <div className="space-y-4">
      {invoice && (
        <p className="text-sm text-(--color-text-secondary) wrap-anywhere">
          {t("invoices:recurring.createSubtitle", { client: invoice.client?.name ?? "" })}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          name="recurring-frequency"
          label={t("invoices:recurring.frequency")}
          value={frequency}
          onChange={(e) => {
            const f = e.target.value as RecurringFrequency;
            setFrequency(f);
            changeRhythm(f, intervalNumber);
          }}
          options={RECURRING_FREQUENCIES.map((f) => ({
            value: f,
            label: t(`invoices:recurring.frequencies.${f}`),
          }))}
        />
        <Input
          name="recurring-interval"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_RECURRING_INTERVAL}
          label={t(`invoices:recurring.intervalLabel.${frequency}`)}
          value={interval}
          onChange={(e) => {
            setIntervalValue(e.target.value);
            const n = Math.min(MAX_RECURRING_INTERVAL, Math.max(1, Math.trunc(Number(e.target.value)) || 1));
            changeRhythm(frequency, n);
          }}
        />
      </div>

      <DateInput
        name="recurring-next-date"
        label={t("invoices:recurring.nextDate")}
        value={nextDate}
        min={todayIso}
        onChange={(e) => {
          setNextDate(e.target.value);
          setNextDateTouched(true);
        }}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          name="recurring-end-mode"
          label={t("invoices:recurring.end")}
          value={endMode}
          onChange={(e) => setEndMode(e.target.value as EndMode)}
          options={(["never", "date", "count"] as const).map((m) => ({
            value: m,
            label: t(`invoices:recurring.endModes.${m}`),
          }))}
        />
        {endMode === "date" && (
          <DateInput
            name="recurring-end-date"
            label={t("invoices:recurring.endDate")}
            value={endDate}
            min={nextDate || todayIso}
            onChange={(e) => setEndDate(e.target.value)}
          />
        )}
        {endMode === "count" && (
          <Input
            name="recurring-max-occurrences"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            label={t("invoices:recurring.maxOccurrences")}
            value={maxOccurrences}
            onChange={(e) => setMaxOccurrences(e.target.value)}
          />
        )}
      </div>

      <label className="flex items-start gap-2 cursor-pointer select-none">
        <input
          type="checkbox"
          name="recurring-auto-issue"
          checked={autoIssue}
          onChange={(e) => setAutoIssue(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
        />
        <span>
          <span className="block text-sm text-(--color-text-primary)">{t("invoices:recurring.autoIssue")}</span>
          <span className="block text-xs text-(--color-text-secondary)">{t("invoices:recurring.autoIssueHint")}</span>
        </span>
      </label>

      <p role="status" className="rounded-lg bg-(--color-bg-secondary) p-3 text-sm text-(--color-text-secondary)">
        {preview.length > 0
          ? t("invoices:recurring.preview", { dates: preview.map((d) => formatDate(isoDay(d))).join(" · ") })
          : t("invoices:recurring.previewNone")}
      </p>

      <ModalFooter>
        <Button variant="secondary" onClick={onClose}>
          {t("common:buttons.cancel")}
        </Button>
        <Button onClick={handleSubmit} isLoading={isPending} disabled={!nextDate || preview.length === 0}>
          {t("common:buttons.save")}
        </Button>
      </ModalFooter>
    </div>
  );
}
