import { useState, type ComponentProps } from "react";
import { useRouter } from "@/lib/navigation";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Eye, Pencil, Pause, Play, StopCircle, AlertTriangle } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Modal,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableNumericCell,
  Badge,
  RowActions,
  ListCard,
  type RowAction,
} from "@/components/ui";
import { useAuthStore } from "@/stores/useAuthStore";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { toast } from "@/stores/useToastStore";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { RecurringInvoice, RecurringStatus } from "@/types";
import {
  useRecurringInvoices,
  useUpdateRecurringInvoice,
  useDeleteRecurringInvoice,
} from "./hooks/useRecurringInvoices";
import { RecurringInvoiceModal } from "./components/RecurringInvoiceModal";
import { useRecurringRhythmLabel } from "./components/recurring-labels";

const STATUS_VARIANT: Record<RecurringStatus, ComponentProps<typeof Badge>["variant"]> = {
  ACTIVE: "success",
  PAUSED: "warning",
  ENDED: "default",
};

/** Running series first, then the paused ones, then those that are over. */
const STATUS_ORDER: Record<RecurringStatus, number> = { ACTIVE: 0, PAUSED: 1, ENDED: 2 };

export function RecurringInvoicesPage() {
  const { t } = useTranslation(["invoices", "common"]);
  const router = useRouter();
  const rhythmLabel = useRecurringRhythmLabel();
  const { isDemoMode, showSubscribePrompt } = useDemoMode();
  const { hasPermission } = useAuthStore();
  const canEdit = hasPermission("invoices", "edit");

  const { data: schedules, isLoading } = useRecurringInvoices();
  const updateSchedule = useUpdateRecurringInvoice();
  const deleteSchedule = useDeleteRecurringInvoice();
  const [editing, setEditing] = useState<RecurringInvoice | null>(null);
  const [stopping, setStopping] = useState<RecurringInvoice | null>(null);

  const sorted = [...(schedules ?? [])].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
  );

  const guard = (action: () => void) => () => {
    if (isDemoMode) {
      showSubscribePrompt();
      return;
    }
    action();
  };

  const setStatus = async (schedule: RecurringInvoice, status: "ACTIVE" | "PAUSED") => {
    try {
      await updateSchedule.mutateAsync({ id: schedule.id, input: { status } });
      toast.success(t(status === "PAUSED" ? "invoices:recurring.paused" : "invoices:recurring.resumed"));
    } catch {
      toast.error(t("invoices:recurring.failed"));
    }
  };

  const handleStop = async () => {
    if (!stopping) return;
    try {
      await deleteSchedule.mutateAsync(stopping.id);
      toast.success(t("invoices:recurring.stopped"));
      setStopping(null);
    } catch {
      toast.error(t("invoices:recurring.failed"));
    }
  };

  const openLastInvoice = (schedule: RecurringInvoice) => {
    if (schedule.last_invoice) router.push(`/invoices/${schedule.last_invoice.id}`);
  };

  const actions = (schedule: RecurringInvoice): RowAction[] => [
    {
      key: "view",
      label: t("invoices:recurring.viewLastInvoice"),
      icon: Eye,
      onSelect: () => openLastInvoice(schedule),
      hidden: !schedule.last_invoice,
    },
    {
      key: "edit",
      label: t("common:buttons.edit"),
      icon: Pencil,
      onSelect: guard(() => setEditing(schedule)),
      hidden: !canEdit,
    },
    {
      key: "pause",
      label: t("invoices:recurring.pause"),
      icon: Pause,
      onSelect: guard(() => setStatus(schedule, "PAUSED")),
      hidden: !canEdit || schedule.status !== "ACTIVE",
    },
    {
      key: "resume",
      label: t("invoices:recurring.resume"),
      icon: Play,
      onSelect: guard(() => setStatus(schedule, "ACTIVE")),
      hidden: !canEdit || schedule.status !== "PAUSED",
    },
    {
      key: "stop",
      label: t("invoices:recurring.stop"),
      icon: StopCircle,
      onSelect: guard(() => setStopping(schedule)),
      danger: true,
      hidden: !canEdit,
    },
  ];

  const statusBadge = (schedule: RecurringInvoice) => (
    <Badge variant={STATUS_VARIANT[schedule.status]}>{t(`invoices:recurring.status.${schedule.status}`)}</Badge>
  );

  const nextLabel = (schedule: RecurringInvoice) =>
    schedule.status === "ENDED" || !schedule.next_run_date ? "-" : formatDate(schedule.next_run_date);

  const lastErrorNote = (schedule: RecurringInvoice) =>
    schedule.last_error ? (
      <p className="mt-1 flex items-start gap-1 text-xs text-warning-700 dark:text-warning-300">
        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        <span>{t(`invoices:recurring.lastErrors.${schedule.last_error}`)}</span>
      </p>
    ) : null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2 sm:items-center sm:gap-4">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push("/invoices")}
          aria-label={t("common:buttons.back")}
          className="max-sm:-ms-2 max-sm:px-2"
        >
          <ArrowLeft className="h-4 w-4 sm:me-2" />
          <span className="max-sm:hidden">{t("common:buttons.back")}</span>
        </Button>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary)">
            {t("invoices:recurring.title")}
          </h1>
          <p className="text-sm sm:text-base text-(--color-text-secondary)">{t("invoices:recurring.subtitle")}</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("invoices:recurring.listTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {/* Phones: one card per series instead of a table to scroll sideways. */}
          <ul className="md:hidden divide-y divide-(--color-border-primary)">
            {sorted.length > 0 ? (
              sorted.map((schedule) => (
                <li key={schedule.id}>
                  <ListCard
                    onActivate={schedule.last_invoice ? () => openLastInvoice(schedule) : undefined}
                    title={schedule.last_invoice?.client?.name || "-"}
                    badge={statusBadge(schedule)}
                    meta={
                      <>
                        {rhythmLabel(schedule.frequency, schedule.interval)} ·{" "}
                        {t("invoices:recurring.columns.next")} {nextLabel(schedule)}
                      </>
                    }
                    amount={schedule.last_invoice ? formatCurrency(schedule.last_invoice.total) : undefined}
                    actions={<RowActions actions={actions(schedule)} />}
                  >
                    {lastErrorNote(schedule)}
                  </ListCard>
                </li>
              ))
            ) : (
              <li className="px-4 py-8 text-center text-gray-500 dark:text-gray-400">{t("invoices:recurring.none")}</li>
            )}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <Table className="min-w-150">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("invoices:recurring.columns.client")}</TableHead>
                  <TableHead>{t("invoices:recurring.columns.rhythm")}</TableHead>
                  <TableHead>{t("invoices:recurring.columns.next")}</TableHead>
                  <TableHead>{t("invoices:recurring.columns.mode")}</TableHead>
                  <TableHead>{t("invoices:recurring.columns.lastInvoice")}</TableHead>
                  <TableHead className="text-end">{t("invoices:fields.totalTtc")}</TableHead>
                  <TableHead>{t("invoices:recurring.columns.status")}</TableHead>
                  <TableHead className="w-px text-end">
                    <span className="sr-only">{t("common:buttons.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.length > 0 ? (
                  sorted.map((schedule) => (
                    <TableRow
                      key={schedule.id}
                      onActivate={schedule.last_invoice ? () => openLastInvoice(schedule) : undefined}
                    >
                      <TableCell>
                        <span className="font-medium">{schedule.last_invoice?.client?.name || "-"}</span>
                        {lastErrorNote(schedule)}
                      </TableCell>
                      <TableCell>{rhythmLabel(schedule.frequency, schedule.interval)}</TableCell>
                      <TableCell className="whitespace-nowrap">{nextLabel(schedule)}</TableCell>
                      <TableCell>
                        {schedule.auto_issue ? t("invoices:recurring.modeAuto") : t("invoices:recurring.modeDraft")}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono">
                        {schedule.last_invoice?.invoice_number ?? "-"}
                      </TableCell>
                      <TableNumericCell className="font-medium">
                        {schedule.last_invoice ? formatCurrency(schedule.last_invoice.total) : "-"}
                      </TableNumericCell>
                      <TableCell>{statusBadge(schedule)}</TableCell>
                      <TableCell>
                        <RowActions actions={actions(schedule)} />
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-gray-500 py-8">
                      {t("invoices:recurring.none")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <RecurringInvoiceModal
        isOpen={!!editing}
        onClose={() => setEditing(null)}
        schedule={editing ?? undefined}
      />

      <Modal isOpen={!!stopping} onClose={() => setStopping(null)} title={t("invoices:recurring.stopTitle")} size="sm">
        <p className="text-(--color-text-secondary) mb-6 wrap-anywhere">{t("invoices:recurring.confirmStop")}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setStopping(null)}>
            {t("common:buttons.cancel")}
          </Button>
          <Button variant="danger" onClick={handleStop} isLoading={deleteSchedule.isPending}>
            {t("invoices:recurring.stop")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
