import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, Users } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableNumericCell,
  RowActions,
  ListCard,
  Select,
  type RowAction,
  ColumnPicker,
} from "@/components/ui";
import { useRouter } from "@/lib/navigation";
import { useTableColumns } from "@/hooks/useTableColumns";
import { useAuthStore } from "@/stores/useAuthStore";
import { LoadMoreSentinel } from "@/components/shared/LoadMoreSentinel";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { usePosRegisters } from "@/features/pos/hooks/usePosSession";
import { useInfinitePosSessions, useSessionCashiers, type SessionFilters } from "./hooks/usePosSessions";
import { CashDifference, SettlementBadge } from "./components/SessionFigures";
import type { PosSessionListItem, PosSessionListStatus } from "@/types";

/**
 * Every till session, for the office: who ran which register, what it sold,
 * and whether the drawer matched at closing. A shortage nobody has dealt with
 * yet is one filter away.
 */
export function PosSessionsPage() {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const isAdmin = useAuthStore((s) => s.currentUser?.role === "admin");
  const [filters, setFilters] = useState<SessionFilters>({});

  const { data: registers } = usePosRegisters();
  const { data: cashiers } = useSessionCashiers();
  const { data: pages, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useInfinitePosSessions(filters);
  const sessions = useMemo(() => pages?.pages.flatMap((page) => page.data), [pages]);

  const columns = useTableColumns(
    "pos-sessions",
    [
      { key: "opened", label: t("history.opened"), hideable: false },
      { key: "register", label: t("history.register") },
      { key: "cashier", label: t("history.cashier") },
      { key: "closed", label: t("history.closed") },
      { key: "tickets", label: t("history.tickets") },
      { key: "sales", label: t("history.sales") },
      { key: "difference", label: t("history.difference"), hideable: false },
      { key: "actions", label: "", hideable: false },
    ],
    sessions
  );

  const open = (id: string) => router.push(`/pos-sessions/${id}`);
  const sessionActions = (id: string): RowAction[] => [
    { key: "view", label: tCommon("buttons.view"), icon: Eye, onSelect: () => open(id), primary: true },
  ];

  const statusOptions: { value: "" | PosSessionListStatus; label: string }[] = [
    { value: "", label: t("history.filters.allStatuses") },
    { value: "unsettled", label: t("history.filters.unsettled") },
    { value: "short", label: t("history.filters.short") },
    { value: "open", label: t("history.filters.open") },
    { value: "closed", label: t("history.filters.closed") },
  ];

  const closedCell = (s: PosSessionListItem) =>
    s.status === "OPEN" ? <Badge variant="info">{t("history.stillOpen")}</Badge> : formatDateTime(s.closed_at);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary)">{t("history.title")}</h1>
          <p className="text-sm sm:text-base text-(--color-text-secondary)">{t("history.subtitle")}</p>
        </div>
        {isAdmin && (
          <Button variant="secondary" onClick={() => router.push("/pos-sessions/staff")}>
            <Users className="h-4 w-4 me-2" />
            {t("staff.title")}
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle>{t("history.listTitle")}</CardTitle>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex lg:items-center">
              <Select
                id="session-filter-status"
                aria-label={t("history.filters.status")}
                value={filters.status ?? ""}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, status: (e.target.value || undefined) as PosSessionListStatus | undefined }))
                }
                options={statusOptions}
              />
              <Select
                id="session-filter-register"
                aria-label={t("history.register")}
                value={filters.registerId ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, registerId: e.target.value || undefined }))}
                options={[
                  { value: "", label: t("history.filters.allRegisters") },
                  ...(registers ?? []).map((r) => ({ value: r.id, label: r.name })),
                ]}
              />
              <Select
                id="session-filter-cashier"
                aria-label={t("history.cashier")}
                value={filters.userId ?? ""}
                onChange={(e) => setFilters((f) => ({ ...f, userId: e.target.value || undefined }))}
                options={[
                  { value: "", label: t("history.filters.allCashiers") },
                  ...(cashiers ?? []).map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
              <div className="max-lg:hidden">
                <ColumnPicker columns={columns} />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center h-40">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
            </div>
          ) : (
            <>
              <ul className="md:hidden divide-y divide-(--color-border-primary)">
                {sessions && sessions.length > 0 ? (
                  sessions.map((s) => (
                    <li key={s.id}>
                      <ListCard
                        onActivate={() => open(s.id)}
                        title={s.register.name}
                        badge={s.status === "OPEN" ? <Badge variant="info">{t("history.stillOpen")}</Badge> : <SettlementBadge session={s} />}
                        meta={<>{s.user_name} · {formatDateTime(s.opened_at)}</>}
                        amount={<CashDifference session={s} />}
                        actions={<RowActions actions={sessionActions(s.id)} />}
                      />
                    </li>
                  ))
                ) : (
                  <li className="px-4 py-8 text-center text-gray-500 dark:text-gray-400">{t("history.empty")}</li>
                )}
              </ul>
              <div className="hidden md:block overflow-x-auto">
                <Table className="min-w-150">
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("history.opened")}</TableHead>
                      {columns.show("register") && <TableHead>{t("history.register")}</TableHead>}
                      {columns.show("cashier") && <TableHead>{t("history.cashier")}</TableHead>}
                      {columns.show("closed") && <TableHead>{t("history.closed")}</TableHead>}
                      {columns.show("tickets") && <TableHead className="text-end">{t("history.tickets")}</TableHead>}
                      {columns.show("sales") && <TableHead className="text-end">{t("history.sales")}</TableHead>}
                      <TableHead className="text-end">{t("history.difference")}</TableHead>
                      <TableHead className="w-px text-end">
                        <span className="sr-only">{tCommon("buttons.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sessions && sessions.length > 0 ? (
                      sessions.map((s) => (
                        <TableRow key={s.id} onActivate={() => open(s.id)}>
                          <TableCell className="whitespace-nowrap font-medium">{formatDateTime(s.opened_at)}</TableCell>
                          {columns.show("register") && <TableCell>{s.register.name}</TableCell>}
                          {columns.show("cashier") && <TableCell>{s.user_name}</TableCell>}
                          {columns.show("closed") && <TableCell className="whitespace-nowrap">{closedCell(s)}</TableCell>}
                          {columns.show("tickets") && <TableNumericCell>{s.transaction_count}</TableNumericCell>}
                          {columns.show("sales") && <TableNumericCell>{formatCurrency(s.total_sales)}</TableNumericCell>}
                          <TableCell className="text-end">
                            <div className="flex flex-col items-end gap-1">
                              <CashDifference session={s} />
                              <SettlementBadge session={s} />
                            </div>
                          </TableCell>
                          <TableCell>
                            <RowActions actions={sessionActions(s.id)} />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={columns.visibleCount} className="text-center text-gray-500 py-8">
                          {t("history.empty")}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              <LoadMoreSentinel
                hasNextPage={!!hasNextPage}
                isFetchingNextPage={isFetchingNextPage}
                fetchNextPage={fetchNextPage}
                loadedCount={sessions?.length ?? 0}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
