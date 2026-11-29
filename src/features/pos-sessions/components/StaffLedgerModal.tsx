import { useTranslation } from "react-i18next";
import { HandCoins, Trash2 } from "lucide-react";
import {
  Button,
  Modal,
  ModalFooter,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableNumericCell,
  TableRow,
} from "@/components/ui";
import { useRouter } from "@/lib/navigation";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useDeleteStaffRepayment, useStaffLedger } from "../hooks/usePosSessions";
import { staffMethodLabel } from "./StaffRepaymentModal";
import type { StaffBalance } from "@/types";

/** One employee's charges and repayments, oldest first, with what is left. */
export function StaffLedgerModal({
  employee,
  onClose,
  onRepay,
}: {
  employee: StaffBalance;
  onClose: () => void;
  onRepay: () => void;
}) {
  const { t } = useTranslation("pos");
  const { t: tCommon } = useTranslation("common");
  const router = useRouter();
  const { data: ledger, isLoading } = useStaffLedger(employee.user_id);
  const deleteRepayment = useDeleteStaffRepayment();

  return (
    <Modal isOpen onClose={onClose} title={t("staff.ledgerTitle", { name: employee.name })} size="lg">
      {isLoading || !ledger ? (
        <div className="flex items-center justify-center h-32">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("staff.date")}</TableHead>
                <TableHead>{t("staff.entry")}</TableHead>
                <TableHead className="text-end">{t("history.amount")}</TableHead>
                <TableHead className="text-end">{t("staff.balance")}</TableHead>
                <TableHead className="w-px">
                  <span className="sr-only">{tCommon("buttons.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.entries.map((e) => (
                <TableRow key={`${e.kind}-${e.id}`}>
                  <TableCell className="whitespace-nowrap">{formatDate(e.date)}</TableCell>
                  <TableCell className="wrap-anywhere">
                    {e.kind === "debt" ? (
                      <>
                        {t("staff.shortageEntry")}
                        {e.session_id && (
                          <>
                            {" · "}
                            <button
                              type="button"
                              className="font-medium text-primary-600 hover:underline dark:text-primary-400"
                              onClick={() => router.push(`/pos-sessions/${e.session_id}`)}
                            >
                              {e.register_name ?? t("history.register")}
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {t("staff.repaymentEntry")} · {staffMethodLabel(e.method, t, tCommon)}
                      </>
                    )}
                    {e.note && <span className="block text-xs text-(--color-text-secondary)">{e.note}</span>}
                  </TableCell>
                  <TableNumericCell
                    className={e.amount > 0 ? "text-danger-600 dark:text-danger-400" : "text-success-600 dark:text-success-400"}
                  >
                    {e.amount > 0 ? "+" : "−"}
                    {formatCurrency(Math.abs(e.amount))}
                  </TableNumericCell>
                  <TableNumericCell className="font-medium">{formatCurrency(e.balance)}</TableNumericCell>
                  <TableCell>
                    {e.kind === "repayment" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("staff.deleteRepayment")}
                        title={t("staff.deleteRepayment")}
                        onClick={() => deleteRepayment.mutate(e.id)}
                        isLoading={deleteRepayment.isPending && deleteRepayment.variables === e.id}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <ModalFooter className="mt-6">
        <Button variant="secondary" onClick={onClose}>
          {tCommon("buttons.close")}
        </Button>
        {(ledger?.balance ?? employee.balance) > 0 && (
          <Button onClick={onRepay}>
            <HandCoins className="h-4 w-4 me-2" />
            {t("staff.recordRepayment")}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
