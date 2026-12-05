import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { recurringInvoiceApi } from "@/lib/api";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import type { CreateRecurringInvoiceInput, UpdateRecurringInvoiceInput } from "@/types";

/**
 * Saving a schedule may produce an invoice on the spot (a first date of
 * today), so every change refreshes the invoices as well as the schedules.
 */
function refreshAfterChange(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ["recurring-invoices"] });
  queryClient.invalidateQueries({ queryKey: ["invoices"] });
  queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
  // An invoice issued on the spot takes its goods out of stock.
  queryClient.invalidateQueries({ queryKey: ["products"] });
  queryClient.invalidateQueries({ queryKey: ["low-stock"] });
}

export function useRecurringInvoices() {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["recurring-invoices", { demo: isDemoMode }],
    queryFn: isDemoMode ? () => [] : recurringInvoiceApi.getAll,
    staleTime: isDemoMode ? Infinity : undefined,
  });
}

export function useCreateRecurringInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRecurringInvoiceInput) => recurringInvoiceApi.create(input),
    onSuccess: () => refreshAfterChange(queryClient),
  });
}

export function useUpdateRecurringInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRecurringInvoiceInput }) =>
      recurringInvoiceApi.update(id, input),
    onSuccess: () => refreshAfterChange(queryClient),
  });
}

export function useDeleteRecurringInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => recurringInvoiceApi.delete(id),
    onSuccess: () => refreshAfterChange(queryClient),
  });
}
