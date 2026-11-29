import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import type { PosSessionListItem, ShortageSettlement } from "@/types";

type SessionLike = Pick<PosSessionListItem, "status" | "cash_difference" | "shortage"> & {
  settlement: ShortageSettlement | null;
};

/** Counted minus expected, signed and coloured: red short, green over. */
export function CashDifference({ session }: { session: Pick<SessionLike, "status" | "cash_difference"> }) {
  if (session.status === "OPEN" || session.cash_difference === null) {
    return <span className="text-(--color-text-tertiary)">—</span>;
  }
  const d = session.cash_difference;
  if (d < 0) return <span className="font-medium text-danger-600 dark:text-danger-400">{formatCurrency(d)}</span>;
  if (d > 0) return <span className="font-medium text-success-600 dark:text-success-400">+{formatCurrency(d)}</span>;
  return <span className="text-(--color-text-secondary)">{formatCurrency(0)}</span>;
}

/** What became of the shortage: still to settle, written off, or charged to someone. */
export function SettlementBadge({ session }: { session: SessionLike }) {
  const { t } = useTranslation("pos");
  if (session.status === "OPEN" || session.shortage <= 0) return null;
  if (!session.settlement) return <Badge variant="warning">{t("history.toSettle")}</Badge>;
  if (session.settlement.kind === "expense") return <Badge>{t("history.settled.expense")}</Badge>;
  return <Badge>{t("history.settled.staff", { name: session.settlement.employee_name })}</Badge>;
}
