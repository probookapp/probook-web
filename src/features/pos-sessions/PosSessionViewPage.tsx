import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ArrowLeft, Undo2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FitAmount,
  Modal,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableNumericCell,
  TableRow,
} from "@/components/ui";
import { useParams, useRouter } from "@/lib/navigation";
import { formatCurrency, formatDate, formatDateTime, formatTime } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useSessionDetail, useSessionTickets, useUnsettleShortage } from "./hooks/usePosSessions";
import { CashDifference } from "./components/SessionFigures";
import { SettleShortageModal } from "./components/SettleShortageModal";
import type { PosTransaction } from "@/types";

/**
 * One till session, start to finish: the float it opened with, what it sold
 * and how it was paid, the cash that went in and out of the drawer, the
 * tickets, and what the count at closing found — with, when money is missing,
 * the owner's answer to it.
 */
export function PosSessionViewPage() {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const { id = "" } = useParams<{ id: string }>();
  const router = useRouter();
  const isAdmin = useAuthStore((s) => s.currentUser?.role === "admin");
  const { data: summary, isLoading } = useSessionDetail(id);
  const { data: tickets } = useSessionTickets(id);
  const unsettle = useUnsettleShortage(id);
  const [settling, setSettling] = useState(false);
  const [undoing, setUndoing] = useState(false);

  if (isLoading || !summary) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  const session = summary.session;
  const isOpen = session.status === "OPEN";
  const cashIn = summary.cash_movements.filter((m) => m.movement_type === "IN").reduce((s, m) => s + m.amount, 0);
  const cashOut = summary.cash_movements.filter((m) => m.movement_type !== "IN").reduce((s, m) => s + m.amount, 0);
  const expected = isOpen ? summary.expected_cash : session.expected_cash ?? summary.expected_cash;
  const surplus = !isOpen && (session.cash_difference ?? 0) > 0 ? session.cash_difference ?? 0 : 0;

  const figures: { label: string; value: React.ReactNode }[] = [
    { label: t("openingFloat"), value: formatCurrency(session.opening_float) },
    { label: t("history.sales"), value: formatCurrency(summary.total_sales) },
    { label: t("history.cashSales"), value: formatCurrency(summary.cash_sales) },
    { label: t("history.cashInOut"), value: `+${formatCurrency(cashIn)} / −${formatCurrency(cashOut)}` },
    { label: t("expectedCash"), value: formatCurrency(expected) },
    { label: t("actualCash"), value: isOpen ? "—" : formatCurrency(session.actual_cash) },
    { label: t("history.difference"), value: <CashDifference session={session} /> },
  ];

  const methodLabel = (method: string) => t(method.toLowerCase(), { defaultValue: method });
  const clientOf = (tx: PosTransaction) => (tx as PosTransaction & { client?: { name: string } | null }).client?.name;

  const handleUndo = async () => {
    try {
      await unsettle.mutateAsync();
      setUndoing(false);
    } catch {
      setUndoing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-2 sm:items-center sm:gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push("/pos-sessions")}
            aria-label={tCommon("buttons.back")}
            className="max-sm:-ms-2 max-sm:px-2"
          >
            <ArrowLeft className="h-4 w-4 sm:me-2" />
            <span className="max-sm:hidden">{tCommon("buttons.back")}</span>
          </Button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary) wrap-anywhere">
              {t("history.viewTitle", { register: summary.register_name })}
            </h1>
            <p className="text-sm text-(--color-text-secondary) wrap-anywhere">
              {summary.user_name} · {formatDateTime(session.opened_at)}
              {session.closed_at ? ` → ${formatDateTime(session.closed_at)}` : ""}
            </p>
          </div>
          {isOpen && <Badge variant="info">{t("history.stillOpen")}</Badge>}
        </div>
      </div>

      {summary.shortage > 0 && (
        <Card className={summary.settlement ? undefined : "border-warning-200 dark:border-warning-800"}>
          <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning-700 dark:text-warning-300" />
              <div className="min-w-0">
                <p className="font-medium text-(--color-text-primary) wrap-anywhere">
                  {t("history.shortageLine", { amount: formatCurrency(summary.shortage) })}
                </p>
                <p className="text-sm text-(--color-text-secondary) wrap-anywhere">
                  {!summary.settlement && (isAdmin ? t("history.shortageHint") : t("history.shortageAdminOnly"))}
                  {summary.settlement?.kind === "expense" && (
                    <>
                      {t("history.settled.expenseLine", { name: summary.settlement.expense_name })}{" "}
                      <button
                        type="button"
                        className="font-medium text-primary-600 hover:underline dark:text-primary-400"
                        onClick={() => router.push("/expenses")}
                      >
                        {t("history.settled.seeExpenses")}
                      </button>
                    </>
                  )}
                  {summary.settlement?.kind === "staff" && (
                    <>
                      {t("history.settled.staffLine", { name: summary.settlement.employee_name })}{" "}
                      {isAdmin && (
                        <button
                          type="button"
                          className="font-medium text-primary-600 hover:underline dark:text-primary-400"
                          onClick={() => router.push("/pos-sessions/staff")}
                        >
                          {t("staff.title")}
                        </button>
                      )}
                    </>
                  )}
                </p>
              </div>
            </div>
            {isAdmin && (
              <div className="flex shrink-0 gap-2">
                {summary.settlement ? (
                  <Button variant="secondary" size="sm" onClick={() => setUndoing(true)}>
                    <Undo2 className="h-4 w-4 me-2" />
                    {t("history.undo")}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setSettling(true)}>
                    {t("history.settle.open")}
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {surplus > 0 && (
        <p className="text-sm text-(--color-text-secondary)">
          {t("history.surplusLine", { amount: formatCurrency(surplus) })}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {figures.map((f) => (
          <div key={f.label} className="min-w-0 rounded-lg border border-(--color-border-primary) bg-(--color-bg-elevated) p-3">
            <p className="text-xs text-(--color-text-secondary) wrap-anywhere">{f.label}</p>
            <p className="mt-1 font-semibold text-(--color-text-primary)">
              {typeof f.value === "string" ? <FitAmount>{f.value}</FitAmount> : f.value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("history.byMethod")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableBody>
                {summary.sales_by_method.length > 0 ? (
                  summary.sales_by_method.map((row) => (
                    <TableRow key={row.method}>
                      <TableCell>{methodLabel(row.method)}</TableCell>
                      <TableNumericCell>{formatCurrency(row.amount)}</TableNumericCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell className="py-6 text-center text-gray-500">{t("history.noSales")}</TableCell>
                  </TableRow>
                )}
                {summary.cancelled_count > 0 && (
                  <TableRow>
                    <TableCell className="text-(--color-text-secondary)">
                      {t("history.cancelledTickets", { count: summary.cancelled_count })}
                    </TableCell>
                    <TableNumericCell className="text-(--color-text-secondary)">
                      {formatCurrency(summary.cancelled_total)}
                    </TableNumericCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("history.movements")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableBody>
                {summary.cash_movements.length > 0 ? (
                  summary.cash_movements.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="whitespace-nowrap">{formatTime(m.created_at)}</TableCell>
                      <TableCell className="wrap-anywhere">
                        {m.movement_type === "IN" ? t("cashIn") : t("cashOut")} · {m.reason}
                      </TableCell>
                      <TableNumericCell
                        className={m.movement_type === "IN" ? "text-success-600 dark:text-success-400" : "text-danger-600 dark:text-danger-400"}
                      >
                        {m.movement_type === "IN" ? "+" : "−"}
                        {formatCurrency(m.amount)}
                      </TableNumericCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell className="py-6 text-center text-gray-500">{t("history.noMovements")}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("history.ticketsTitle", { count: tickets?.length ?? 0 })}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table className="min-w-150">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("history.ticket")}</TableHead>
                  <TableHead>{t("history.time")}</TableHead>
                  <TableHead>{t("history.client")}</TableHead>
                  <TableHead>{t("history.paidBy")}</TableHead>
                  <TableHead className="text-end">{t("history.amount")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets && tickets.length > 0 ? (
                  tickets.map((tx) => (
                    <TableRow key={tx.id}>
                      <TableCell className="whitespace-nowrap font-mono">
                        {tx.ticket_number}
                        {tx.status !== "COMPLETED" && (
                          <Badge variant="danger" className="ms-2">
                            {t(`history.ticketStatus.${tx.status}`)}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{formatTime(tx.transaction_date)}</TableCell>
                      <TableCell className="wrap-anywhere">{clientOf(tx) ?? "—"}</TableCell>
                      <TableCell className="wrap-anywhere">
                        {[...new Set(tx.payments.map((p) => methodLabel(p.payment_method)))].join(", ") || "—"}
                      </TableCell>
                      <TableNumericCell className={tx.status === "COMPLETED" ? "font-medium" : "line-through text-(--color-text-tertiary)"}>
                        {formatCurrency(tx.final_amount)}
                      </TableNumericCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-gray-500">
                      {t("history.noSales")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {settling && (
        <SettleShortageModal
          isOpen
          onClose={() => setSettling(false)}
          sessionId={session.id}
          shortage={summary.shortage}
          registerName={summary.register_name}
          cashierId={session.user_id}
          closedOn={formatDate(session.closed_at)}
        />
      )}

      <Modal isOpen={undoing} onClose={() => setUndoing(false)} title={t("history.undo")} size="sm">
        <p className="mb-6 text-(--color-text-secondary) wrap-anywhere">
          {summary.settlement?.kind === "expense" ? t("history.undoExpenseConfirm") : t("history.undoStaffConfirm")}
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setUndoing(false)}>
            {tCommon("buttons.cancel")}
          </Button>
          <Button variant="danger" onClick={handleUndo} isLoading={unsettle.isPending}>
            {t("history.undo")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
