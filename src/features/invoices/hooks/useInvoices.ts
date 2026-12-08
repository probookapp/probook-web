import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { invoiceApi, paymentApi } from "@/lib/api";
import { toast } from "@/stores/useToastStore";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { DEMO_INVOICES } from "@/lib/demo-data";
import { LIST_PAGE_SIZE } from "@/lib/pagination";
import { filterByStatus } from "@/lib/document-status";
import { filterByTag } from "@/lib/document-tags";
import type {
  CreateInvoiceInput,
  UpdateInvoiceInput,
  CreatePaymentInput,
  CursorPage,
  InvoiceListItem,
} from "@/types";

export function useInvoices() {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["invoices", { demo: isDemoMode }],
    queryFn: isDemoMode ? () => DEMO_INVOICES : invoiceApi.getAll,
    staleTime: isDemoMode ? Infinity : undefined,
  });
}

/** Cursor-paginated invoices list (lean rows) for the invoices list page. */
/** `status` is a comma-separated list of states, or undefined for every state. */
/** `tag` is one tag id — a second axis, so it narrows whatever state is chosen. */
export function useInfiniteInvoices(status?: string, archived?: string, tag?: string) {
  const { isDemoMode } = useDemoMode();
  return useInfiniteQuery({
    // Shares the ["invoices"] prefix so existing invalidations refresh it too.
    queryKey: ["invoices", "infinite", status ?? null, archived ?? null, tag ?? null, { demo: isDemoMode }],
    queryFn: isDemoMode
      ? (): CursorPage<InvoiceListItem> => ({
          data: filterByTag(filterByStatus(DEMO_INVOICES, status), tag).map((i) => ({
            ...i,
            paid_total: i.payments?.reduce((sum, p) => sum + p.amount, 0) ?? 0,
          })),
          next_cursor: null,
        })
      : ({ pageParam }) =>
          invoiceApi.getPage({ limit: LIST_PAGE_SIZE, cursor: pageParam, status, archived, tag }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    staleTime: isDemoMode ? Infinity : undefined,
  });
}

export function useInvoice(id: string) {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["invoices", id, { demo: isDemoMode }],
    queryFn: isDemoMode
      ? () => DEMO_INVOICES.find((i) => i.id === id) ?? DEMO_INVOICES[0]
      : () => invoiceApi.getById(id),
    enabled: !!id,
  });
}

export function useCreateInvoice() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateInvoiceInput) => invoiceApi.create(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useUpdateInvoice() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpdateInvoiceInput) => invoiceApi.update(input),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["invoices", variables.id] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useDeleteInvoice() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => invoiceApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useMarkInvoicePaid() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, paymentMethod }: { id: string; paymentMethod?: string }) =>
      invoiceApi.markAsPaid(id, paymentMethod),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["invoices", id] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useIssueInvoice() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => invoiceApi.issue(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["invoices", id] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
      // Issuing decrements stock — refresh anything that shows on-hand.
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["pos-products"] });
      queryClient.invalidateQueries({ queryKey: ["low-stock"] });
    },
  });
}

export function useVerifyInvoiceIntegrity(id: string) {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["invoice-integrity", id],
    queryFn: isDemoMode ? () => true : () => invoiceApi.verifyIntegrity(id),
    enabled: !!id && !isDemoMode,
  });
}

export function usePayments(invoiceId: string) {
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ["payments", invoiceId, { demo: isDemoMode }],
    queryFn: isDemoMode
      ? () => DEMO_INVOICES.find((i) => i.id === invoiceId)?.payments ?? []
      : () => paymentApi.getByInvoice(invoiceId),
    enabled: !!invoiceId,
  });
}

export function useCreatePayment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreatePaymentInput) => paymentApi.create(input),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["payments", variables.invoice_id] });
      queryClient.invalidateQueries({ queryKey: ["invoices", variables.invoice_id] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useDeletePayment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => paymentApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

export function useDuplicateInvoice() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("common");

  return useMutation({
    mutationFn: (id: string) => invoiceApi.duplicate(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
    onError: (err) => {
      toast.error(typeof err === "string" ? err : t("messages.error"));
    },
  });
}

export function useConvertInvoiceToDeliveryNote() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => invoiceApi.convertToDeliveryNote(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["deliveryNotes"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
}

export function useCreateInvoiceFromDeliveryNotes() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (deliveryNoteIds: string[]) => invoiceApi.createFromDeliveryNotes(deliveryNoteIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
      queryClient.invalidateQueries({ queryKey: ["deliveryNotes"] });
    },
  });
}

export function useBatchDeleteInvoices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => invoiceApi.batchDelete(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
    },
  });
}

/**
 * Put a document away, or bring it back.
 *
 * Archiving never changes what the document is worth or what it declares —
 * it only leaves the working list. See src/lib/archive-server.ts.
 */
export function useArchiveInvoice() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      archived ? invoiceApi.archive(id) : invoiceApi.unarchive(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
}
