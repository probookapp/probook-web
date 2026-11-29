import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Eye, HandCoins } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ListCard,
  RowActions,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableNumericCell,
  TableRow,
  type RowAction,
} from "@/components/ui";
import { useRouter } from "@/lib/navigation";
import { formatCurrency } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useStaffBalances } from "./hooks/usePosSessions";
import { StaffLedgerModal } from "./components/StaffLedgerModal";
import { StaffRepaymentModal } from "./components/StaffRepaymentModal";
import type { StaffBalance } from "@/types";

/**
 * What each employee owes the business — till shortages charged to them,
 * minus what they paid back — and the place to record a repayment.
 */
export function StaffBalancesPage() {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  // What employees owe is the owner's business: the API refuses everyone else.
  const isAdmin = useAuthStore((s) => s.currentUser?.role === "admin");
  useEffect(() => {
    if (!isAdmin) router.replace("/pos-sessions");
  }, [isAdmin, router]);
  const { data: balances, isLoading } = useStaffBalances(isAdmin);
  const [ledgerOf, setLedgerOf] = useState<StaffBalance | null>(null);
  const [repaying, setRepaying] = useState<StaffBalance | null>(null);

  const actions = (row: StaffBalance): RowAction[] => [
    { key: "view", label: t("staff.viewLedger"), icon: Eye, onSelect: () => setLedgerOf(row), primary: true },
    {
      key: "repay",
      label: t("staff.recordRepayment"),
      icon: HandCoins,
      onSelect: () => setRepaying(row),
      hidden: row.balance <= 0,
    },
  ];

  if (!isAdmin) return null;

  const balanceCell = (row: StaffBalance) =>
    row.balance > 0 ? (
      <span className="font-medium text-danger-600 dark:text-danger-400">{formatCurrency(row.balance)}</span>
    ) : (
      <Badge variant="success">{t("staff.settledUp")}</Badge>
    );

  return (
    <div className="space-y-6">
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
          <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary)">{t("staff.title")}</h1>
          <p className="text-sm sm:text-base text-(--color-text-secondary)">{t("staff.subtitle")}</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("staff.listTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex items-center justify-center h-40">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
            </div>
          ) : (
            <>
              <ul className="md:hidden divide-y divide-(--color-border-primary)">
                {balances && balances.length > 0 ? (
                  balances.map((row) => (
                    <li key={row.user_id}>
                      <ListCard
                        onActivate={() => setLedgerOf(row)}
                        title={row.name}
                        meta={t("staff.chargedRepaid", {
                          charged: formatCurrency(row.charged),
                          repaid: formatCurrency(row.repaid),
                        })}
                        amount={balanceCell(row)}
                        actions={<RowActions actions={actions(row)} />}
                      />
                    </li>
                  ))
                ) : (
                  <li className="px-4 py-8 text-center text-gray-500 dark:text-gray-400">{t("staff.empty")}</li>
                )}
              </ul>
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("staff.employee")}</TableHead>
                      <TableHead className="text-end">{t("staff.charged")}</TableHead>
                      <TableHead className="text-end">{t("staff.repaid")}</TableHead>
                      <TableHead className="text-end">{t("staff.balance")}</TableHead>
                      <TableHead className="w-px text-end">
                        <span className="sr-only">{tCommon("buttons.actions")}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {balances && balances.length > 0 ? (
                      balances.map((row) => (
                        <TableRow key={row.user_id} onActivate={() => setLedgerOf(row)}>
                          <TableCell className="font-medium wrap-anywhere">
                            {row.name}
                            {!row.is_active && (
                              <span className="ms-2 text-xs text-(--color-text-tertiary)">{t("staff.inactive")}</span>
                            )}
                          </TableCell>
                          <TableNumericCell>{formatCurrency(row.charged)}</TableNumericCell>
                          <TableNumericCell>{formatCurrency(row.repaid)}</TableNumericCell>
                          <TableCell className="text-end">{balanceCell(row)}</TableCell>
                          <TableCell>
                            <RowActions actions={actions(row)} />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-gray-500 py-8">
                          {t("staff.empty")}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {ledgerOf && (
        <StaffLedgerModal
          employee={ledgerOf}
          onClose={() => setLedgerOf(null)}
          onRepay={() => {
            setRepaying(ledgerOf);
            setLedgerOf(null);
          }}
        />
      )}
      {repaying && <StaffRepaymentModal employee={repaying} onClose={() => setRepaying(null)} />}
    </div>
  );
}
