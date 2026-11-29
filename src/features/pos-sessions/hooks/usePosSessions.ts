import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { posApi } from "@/lib/api";
import { apiErrorCode } from "@/lib/api-adapter";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { useToastStore } from "@/stores/useToastStore";
import { LIST_PAGE_SIZE } from "@/lib/pagination";
import type {
  CreateStaffRepaymentInput,
  CursorPage,
  PosSessionListItem,
  PosSessionListStatus,
  SettleShortageInput,
} from "@/types";

export interface SessionFilters {
  registerId?: string;
  userId?: string;
  status?: PosSessionListStatus;
}

/** The office's till session history, newest first, filtered on the server. */
export function useInfinitePosSessions(filters: SessionFilters) {
  const { isDemoMode } = useDemoMode();
  return useInfiniteQuery({
    queryKey: ["pos-sessions", "infinite", filters, { demo: isDemoMode }],
    queryFn: isDemoMode
      ? (): CursorPage<PosSessionListItem> => ({ data: [], next_cursor: null })
      : ({ pageParam }) => posApi.getSessionsPage({ limit: LIST_PAGE_SIZE, cursor: pageParam, ...filters }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    staleTime: isDemoMode ? Infinity : undefined,
  });
}

export function useSessionCashiers() {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["pos-sessions", "cashiers"],
    queryFn: posApi.getSessionCashiers,
    enabled: !isDemoMode,
  });
}

export function useSessionDetail(id: string) {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["pos-sessions", "detail", id],
    queryFn: () => posApi.getSessionSummary(id),
    enabled: !!id && !isDemoMode,
  });
}

export function useSessionTickets(id: string) {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["pos-sessions", "tickets", id],
    queryFn: () => posApi.getSessionTransactions(id),
    enabled: !!id && !isDemoMode,
  });
}

/** Everything a settlement touches: the history, expenses, staff balances, the cash journal. */
function useInvalidateSettlement() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["pos-sessions"] });
    queryClient.invalidateQueries({ queryKey: ["staff-balances"] });
    queryClient.invalidateQueries({ queryKey: ["expenses"] });
    queryClient.invalidateQueries({ queryKey: ["reports"] });
  };
}

/** The toast for a refused settlement, by the code the server answered with. */
function useSettlementError() {
  const addToast = useToastStore((state) => state.addToast);
  const { t } = useTranslation("pos");
  return (error: unknown) => {
    const code = apiErrorCode(error);
    const known = ["ALREADY_SETTLED", "ALREADY_REPAID", "MORE_THAN_OWED", "NO_SHORTAGE", "SESSION_OPEN"];
    addToast({
      type: "error",
      message: code && known.includes(code) ? t(`history.errors.${code}`) : t("history.errors.generic"),
    });
  };
}

export function useSettleShortage(sessionId: string) {
  const invalidate = useInvalidateSettlement();
  const onError = useSettlementError();
  const addToast = useToastStore((state) => state.addToast);
  const { t } = useTranslation("pos");
  return useMutation({
    mutationFn: (input: SettleShortageInput) => posApi.settleShortage(sessionId, input),
    onSuccess: (_data, input) => {
      invalidate();
      addToast({
        type: "success",
        message: input.mode === "expense" ? t("history.settled.expenseDone") : t("history.settled.staffDone"),
      });
    },
    onError,
  });
}

export function useUnsettleShortage(sessionId: string) {
  const invalidate = useInvalidateSettlement();
  const onError = useSettlementError();
  return useMutation({
    mutationFn: () => posApi.unsettleShortage(sessionId),
    onSuccess: invalidate,
    onError,
  });
}

export function useStaffBalances(enabled = true) {
  return useQuery({ queryKey: ["staff-balances"], queryFn: posApi.getStaffBalances, enabled });
}

export function useStaffLedger(userId: string | null) {
  return useQuery({
    queryKey: ["staff-balances", "ledger", userId],
    queryFn: () => posApi.getStaffLedger(userId as string),
    enabled: !!userId,
  });
}

export function useCreateStaffRepayment() {
  const invalidate = useInvalidateSettlement();
  const onError = useSettlementError();
  const addToast = useToastStore((state) => state.addToast);
  const { t } = useTranslation("pos");
  return useMutation({
    mutationFn: (input: CreateStaffRepaymentInput) => posApi.createStaffRepayment(input),
    onSuccess: () => {
      invalidate();
      addToast({ type: "success", message: t("staff.repaymentSaved") });
    },
    onError,
  });
}

export function useDeleteStaffRepayment() {
  const invalidate = useInvalidateSettlement();
  const onError = useSettlementError();
  return useMutation({
    mutationFn: (id: string) => posApi.deleteStaffRepayment(id),
    onSuccess: invalidate,
    onError,
  });
}
