"use client";

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDate, getLocale } from "@/lib/utils";
import { CheckCircle, Plus, Pencil, RotateCcw, Download, Trash2, FileDown, Stamp, Mail } from "lucide-react";
import { exportToCsv } from "@/lib/csv-export";
import {
  Button,
  Card,
  CardContent,
  Modal,
  Input,
  DateInput,
  Badge,
  Select,
  SearchableSelect,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  PageHeader,
  RowActions,
  type RowAction,
  ColumnPicker,
} from "@/components/ui";
import { LoadMoreSentinel } from "@/components/shared/LoadMoreSentinel";
import { useTableColumns } from "@/hooks/useTableColumns";
import {
  useAdminSubscriptionInvoicesInfinite,
  useMarkInvoicePaid,
  useCreateSubscriptionInvoice,
  useUpdateSubscriptionInvoice,
  useDeleteSubscriptionInvoice,
} from "./hooks/useSubscriptionInvoices";
import { useAdminSubscriptions } from "@/features/admin/subscriptions/hooks/useSubscriptions";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";
import { useAdminLabels } from "@/features/admin/hooks/useAdminLabels";
import { MobileCard, MobileCardList } from "@/features/admin/components/MobileCard";
import {
  BulkBar,
  RowCheckbox,
  runBulk,
  useRowSelection,
} from "@/features/admin/components/BulkSelection";
import { toast } from "@/stores/useToastStore";
import { CURRENCY_CODES, REFERENCE_CURRENCY } from "@/lib/currencies";
import { adminBillingSettingsApi } from "@/lib/admin-api";
import { downloadSubscriptionInvoice } from "@/features/pdf/subscription-invoice-download";
import { useFilterFromUrl } from "@/hooks/useFilterFromUrl";

type Invoice = Record<string, unknown>;

// Same set the plan and coupon editors offer.
const CURRENCIES = CURRENCY_CODES;
type Subscription = Record<string, unknown>;

const emptyCreate = {
  subscription_id: "",
  amount: "",
  currency: REFERENCE_CURRENCY,
  status: "unpaid",
  period_start: "",
  period_end: "",
  paid_at: "",
  payment_method: "cash",
};

/** Today as YYYY-MM-DD in local time: the default payment date. */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** An API timestamp as the YYYY-MM-DD a date field holds, or "". */
function isoDay(value: unknown): string {
  if (!value) return "";
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

function formatAmount(amount: number, currency: string): string {
  return (
    (amount / 100).toLocaleString(getLocale(), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) +
    " " +
    currency
  );
}

/**
 * Paid green, unpaid amber, refunded red. A void invoice (its subscription was
 * cancelled before it was paid) was never owed: grey, and like a refunded one
 * it has nothing left to settle.
 */
function invoiceBadgeVariant(status: unknown): "success" | "warning" | "danger" | "default" {
  if (status === "paid") return "success";
  if (status === "refunded") return "danger";
  if (status === "void") return "default";
  return "warning";
}

/**
 * The coupon behind an invoice's amount: the amount is what was billed, net of
 * the discount, and nothing used to say a discount had been taken off.
 */
function discountNote(invoice: Record<string, unknown>) {
  const sub = (invoice.subscription || {}) as Record<string, unknown>;
  const discount = Number(sub.discount_amount || 0);
  if (discount <= 0) return null;
  const currency = String(invoice.currency || REFERENCE_CURRENCY);
  const code = String((sub.coupon as Record<string, unknown> | null)?.code || "");
  return (
    <DiscountLine
      code={code}
      discount={formatAmount(discount, currency)}
      gross={formatAmount(Number(invoice.amount || 0) + discount, currency)}
    />
  );
}

function DiscountLine({ code, discount, gross }: { code: string; discount: string; gross: string }) {
  const { t } = useTranslation("admin");
  return (
    <span className="block text-xs font-normal text-gray-500 dark:text-gray-400">
      {t("subscriptionInvoices.discountNote", { gross, discount, code: code || "-" })}
    </span>
  );
}

export function SubscriptionInvoicesPage() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("admin");
  const labels = useAdminLabels();
  const superOnly = useSuperAdminOnly();
  const [statusFilter, setStatusFilter] = useState<string>("");
  useFilterFromUrl("status", ["unpaid", "paid", "refunded", "void"], setStatusFilter);
  const [markPaidModal, setMarkPaidModal] = useState<Invoice | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paidAt, setPaidAt] = useState("");
  // E-mail the invoice once issued: starts at the billing page's default, the
  // admin can untick it for this one.
  const { data: billing } = useQuery({ queryKey: ["admin-billing-settings"], queryFn: adminBillingSettingsApi.get });
  const emailDefault = billing?.email_invoices !== false;
  const [sendEmail, setSendEmail] = useState<boolean | null>(null);
  const sendEmailValue = sendEmail ?? emailDefault;
  const emailToggle = (name: string) => (
    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
      <input
        type="checkbox"
        name={name}
        checked={sendEmailValue}
        onChange={(e) => setSendEmail(e.target.checked)}
        className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
      />
      {t("subscriptionInvoices.sendEmail")}
    </label>
  );
  const [createForm, setCreateForm] = useState(emptyCreate);
  const [createOpen, setCreateOpen] = useState(false);
  const [editInvoice, setEditInvoice] = useState<Invoice | null>(null);
  const [editForm, setEditForm] = useState({
    amount: "",
    currency: REFERENCE_CURRENCY,
    status: "unpaid",
    payment_method: "cash",
    paid_at: "",
  });
  const [refundTarget, setRefundTarget] = useState<Invoice | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);

  // Status is forwarded to the route's server-side filter.
  const filters = statusFilter ? { status: statusFilter } : undefined;
  const {
    data: invoicePages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useAdminSubscriptionInvoicesInfinite(filters);
  const invoices = useMemo(
    () => invoicePages?.pages.flatMap((page) => page.data),
    [invoicePages]
  );
  // The create-invoice picker is the only consumer of the full subscription
  // list, so it is fetched when that modal opens rather than on page load.
  const { data: subsData } = useAdminSubscriptions(undefined, { enabled: createOpen });
  const subscriptions = (subsData || []) as Subscription[];
  const selection = useRowSelection();
  const [bulkPaidOpen, setBulkPaidOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const markPaid = useMarkInvoicePaid();
  const createInvoice = useCreateSubscriptionInvoice();
  const updateInvoice = useUpdateSubscriptionInvoice();
  const deleteInvoice = useDeleteSubscriptionInvoice();

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteInvoice.mutateAsync(String(deleteTarget.id));
    } catch {
      return;
    }
    setDeleteTarget(null);
  };

  // Picking the subscription fills in the price it was sold at and its period,
  // so recording a payment taken offline is a matter of confirming the date.
  const handlePickSubscription = (value: string) => {
    const sub = subscriptions.find((s) => String(s.id) === value);
    setCreateForm((p) => ({
      ...p,
      subscription_id: value,
      amount: sub?.price_at_purchase != null ? String(Number(sub.price_at_purchase) / 100) : p.amount,
      currency: sub?.currency ? String(sub.currency) : p.currency,
      period_start: isoDay(sub?.current_period_start) || p.period_start,
      period_end: isoDay(sub?.current_period_end) || p.period_end,
    }));
  };

  const handleCreate = async () => {
    if (!createForm.subscription_id || !createForm.amount) return;
    try {
      await createInvoice.mutateAsync({
        subscription_id: createForm.subscription_id,
        amount: Math.round(parseFloat(createForm.amount) * 100),
        currency: createForm.currency,
        status: createForm.status,
        period_start: createForm.period_start || undefined,
        period_end: createForm.period_end || undefined,
        ...(createForm.status === "paid"
          ? {
              paid_at: createForm.paid_at || todayIso(),
              payment_method: createForm.payment_method,
              send_email: sendEmailValue,
            }
          : {}),
      });
    } catch {
      // The admin error toast already says why; the form stays open to fix it.
      return;
    }
    setCreateOpen(false);
    setCreateForm(emptyCreate);
  };

  const handleOpenEdit = (invoice: Invoice) => {
    setEditInvoice(invoice);
    setEditForm({
      amount: String(Number(invoice.amount || 0) / 100),
      currency: String(invoice.currency || REFERENCE_CURRENCY),
      status: String(invoice.status || "unpaid"),
      payment_method: String(invoice.payment_method || "cash"),
      paid_at: isoDay(invoice.paid_at),
    });
  };

  const handleSaveEdit = async () => {
    if (!editInvoice) return;
    try {
      await updateInvoice.mutateAsync({
        id: String(editInvoice.id),
        input: {
          amount: Math.round(parseFloat(editForm.amount || "0") * 100),
          currency: editForm.currency,
          status: editForm.status,
          ...(editForm.status === "paid"
            ? {
                payment_method: editForm.payment_method,
                paid_at: editForm.paid_at || todayIso(),
                send_email: sendEmailValue,
              }
            : {}),
        },
      });
    } catch {
      return;
    }
    setEditInvoice(null);
  };

  const handleRefund = async () => {
    if (!refundTarget) return;
    try {
      await updateInvoice.mutateAsync({
        id: String(refundTarget.id),
        input: {
          status: "refunded",
          // An issued invoice is cancelled by a credit note carrying this.
          ...(refundTarget.legal_number ? { reason: refundReason, send_email: sendEmailValue } : {}),
        },
      });
    } catch {
      return;
    }
    setRefundTarget(null);
  };

  const handleBulkMarkPaid = async () => {
    setBulkBusy(true);
    try {
      // One summary toast: a per-row failure would otherwise raise the global
      // error toast once per invoice in the batch.
      const { ok, failed } = await runBulk(selection.selected, (id) =>
        markPaid.mutateAsync({ id, payment_method: paymentMethod, paid_at: paidAt || undefined, send_email: sendEmailValue })
      );
      if (failed === 0) toast.success(t("bulk.done", { count: ok }));
      else toast.warning(t("bulk.partial", { ok, failed }));
      selection.clear();
      setBulkPaidOpen(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleOpenMarkPaid = (invoice: Invoice) => {
    setSendEmail(null);
    setMarkPaidModal(invoice);
    setPaymentMethod("cash");
    setPaidAt(todayIso());
  };

  const handleCloseMarkPaid = () => {
    setMarkPaidModal(null);
    setPaymentMethod("cash");
  };

  const handleSubmitMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!markPaidModal) return;
    try {
      await markPaid.mutateAsync({
        id: String(markPaidModal.id),
        payment_method: paymentMethod,
        paid_at: paidAt || undefined,
        send_email: sendEmailValue,
      });
    } catch {
      return;
    }
    handleCloseMarkPaid();
  };

  const columns = useTableColumns(
    "admin-subscription-invoices",
    [
      { key: "select", label: "", hideable: false },
      { key: "number", label: t("subscriptionInvoices.invoiceNumber"), hideable: false },
      { key: "tenant", label: t("subscriptionInvoices.tenant") },
      { key: "plan", label: t("subscriptionInvoices.plan") },
      { key: "amount", label: t("subscriptionInvoices.amount") },
      { key: "status", label: t("subscriptionInvoices.status") },
      { key: "paymentMethod", label: t("subscriptionInvoices.paymentMethod"), isEmpty: (i: Invoice) => !i.payment_method },
      { key: "paidAt", label: t("subscriptionInvoices.paidAt"), isEmpty: (i: Invoice) => !i.paid_at },
      { key: "period", label: t("subscriptionInvoices.period") },
      { key: "actions", label: "", hideable: false },
    ],
    invoices as Invoice[] | undefined
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  const invoiceList = (invoices || []) as Invoice[];
  // Only unpaid invoices can be settled in bulk.
  const unpaidIds = invoiceList
    .filter((invoice) => invoice.status === "unpaid")
    .map((invoice) => String(invoice.id));

  /**
   * The legal number once issued; before that the internal reference, marked
   * as not an invoice yet (a payment request, or paid but not issued).
   */
  const invoiceNumberCell = (invoice: Invoice) =>
    invoice.legal_number ? (
      String(invoice.legal_number)
    ) : (
      <span className="font-normal">
        {String(invoice.invoice_number || "-")}
        <span className="ms-2 text-xs text-gray-500 dark:text-gray-400">
          {invoice.status === "paid" ? t("subscriptionInvoices.notIssued") : t("subscriptionInvoices.paymentRequest")}
        </span>
      </span>
    );

  const creditNoteOf = (invoice: Invoice) =>
    ((invoice.credit_notes as { issued_data: unknown }[] | undefined) ?? [])[0];

  const handleSend = async (invoice: Invoice) => {
    try {
      await adminBillingSettingsApi.sendInvoice(String(invoice.id));
      toast.success(t("subscriptionInvoices.sent", { number: String(invoice.legal_number) }));
    } catch {
      // The admin error toast says why (no address, mail refused).
    }
  };

  const handleIssue = async (invoice: Invoice) => {
    try {
      await adminBillingSettingsApi.issueInvoice(String(invoice.id), { send_email: emailDefault });
      queryClient.invalidateQueries({ queryKey: ["admin-subscription-invoices"] });
    } catch {
      // The admin error toast says why (seller identity incomplete).
    }
  };

  /** The row's actions, shared by the table row and the phone card. */
  const invoiceActions = (invoice: Invoice): RowAction[] => {
    const isPaid = invoice.status === "paid";
    const isRefunded = invoice.status === "refunded" || invoice.status === "void";
    const issued = Boolean(invoice.legal_number);
    return [
      {
        key: "download",
        label: t("subscriptionInvoices.downloadPdf"),
        icon: FileDown,
        onSelect: () => downloadSubscriptionInvoice(invoice.issued_data),
        primary: true,
        hidden: !issued || !invoice.issued_data,
      },
      {
        key: "creditNote",
        label: t("subscriptionInvoices.downloadCreditNote"),
        icon: FileDown,
        onSelect: () => downloadSubscriptionInvoice(creditNoteOf(invoice)?.issued_data),
        hidden: !creditNoteOf(invoice),
      },
      {
        key: "send",
        label: t("subscriptionInvoices.sendByEmail"),
        icon: Mail,
        onSelect: () => handleSend(invoice),
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        hidden: !issued,
      },
      {
        // Paid before the seller identity was complete: issued on demand.
        key: "issue",
        label: t("subscriptionInvoices.issue"),
        icon: Stamp,
        onSelect: () => handleIssue(invoice),
        primary: true,
        tone: "success",
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        hidden: issued || !isPaid,
      },
      {
        key: "markPaid",
        label: t("subscriptionInvoices.markPaid"),
        icon: CheckCircle,
        onSelect: () => handleOpenMarkPaid(invoice),
        primary: true,
        tone: "success",
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        hidden: isPaid || isRefunded,
      },
      {
        key: "edit",
        label: t("subscriptionInvoices.edit"),
        icon: Pencil,
        onSelect: () => handleOpenEdit(invoice),
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        // An issued invoice is a legal document: it no longer changes.
        hidden: issued,
      },
      {
        key: "refund",
        label: t("subscriptionInvoices.refund"),
        icon: RotateCcw,
        onSelect: () => {
          setRefundReason("");
          setSendEmail(null);
          setRefundTarget(invoice);
        },
        danger: true,
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        hidden: !isPaid,
      },
      {
        // No money moved on it: an invoice that should never have been issued
        // can go. Paid and refunded ones stay as the record of a payment.
        key: "delete",
        label: t("subscriptionInvoices.delete"),
        icon: Trash2,
        onSelect: () => setDeleteTarget(invoice),
        danger: true,
        disabled: !superOnly.allowed,
        disabledReason: superOnly.icon.title,
        hidden: invoice.status !== "unpaid" && invoice.status !== "void",
      },
    ];
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("subscriptionInvoices.title")}
        subtitle={t("subscriptionInvoices.subtitle")}
        actions={
          <div className="flex flex-wrap items-end gap-3 max-sm:w-full">
            <div className="w-full sm:w-48">
              <Select
                name="status-filter"
                label={t("subscriptionInvoices.statusFilter")}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { value: "", label: t("subscriptionInvoices.allStatuses") },
                  { value: "unpaid", label: t("subscriptionInvoices.unpaid") },
                  { value: "paid", label: t("subscriptionInvoices.paid") },
                  { value: "refunded", label: t("subscriptionInvoices.refunded") },
                  { value: "void", label: labels.status("void") },
                ]}
              />
            </div>
            <ColumnPicker columns={columns} />
          </div>
        }
        secondaryActions={[
          {
            key: "export",
            label: t("subscriptionInvoices.exportCsv"),
            icon: Download,
            disabled: invoiceList.length === 0,
            onSelect: () =>
              exportToCsv(
                invoiceList,
                [
                  { header: t("subscriptionInvoices.invoiceNumber"), accessor: (r) => String(r.legal_number ?? r.invoice_number ?? "") },
                  { header: t("subscriptionInvoices.tenant"), accessor: (r) => String(((r.subscription as Record<string, unknown>)?.tenant as Record<string, unknown>)?.name ?? "") },
                  { header: t("subscriptionInvoices.plan"), accessor: (r) => labels.planName((r.subscription as Record<string, unknown>)?.plan) },
                  { header: t("subscriptionInvoices.amount"), accessor: (r) => Number(r.amount ?? 0) / 100 },
                  { header: t("subscriptionInvoices.currency"), accessor: (r) => String(r.currency ?? "") },
                  { header: t("subscriptionInvoices.status"), accessor: (r) => (r.status ? labels.status(r.status) : "") },
                  { header: t("subscriptionInvoices.paidAt"), accessor: (r) => (r.paid_at ? String(r.paid_at).slice(0, 10) : "") },
                ],
                "subscription-invoices"
              ),
          },
        ]}
        primaryAction={{
          label: t("subscriptionInvoices.newInvoice"),
          icon: Plus,
          onClick: () => { setCreateForm(emptyCreate); setCreateOpen(true); },
          ...superOnly.button,
        }}
      />

      <Card>
        <CardContent className="p-0">
          <BulkBar count={selection.selected.length} onClear={selection.clear}>
            <Button
              {...superOnly.button}
              size="sm"
              onClick={() => {
                setPaymentMethod("cash");
                setBulkPaidOpen(true);
              }}
              isLoading={bulkBusy}
            >
              <CheckCircle className="h-4 w-4 me-1" />
              {t("bulk.markPaid")}
            </Button>
          </BulkBar>
          <MobileCardList
            isEmpty={invoiceList.length === 0}
            emptyLabel={t("subscriptionInvoices.empty")}
          >
            {invoiceList.map((invoice) => {
              const subscription = (invoice.subscription || {}) as Subscription;
              const plan = (subscription.plan || {}) as Record<string, unknown>;
              const tenant = (subscription.tenant || {}) as Record<string, unknown>;
              const isPaid = invoice.status === "paid";
              const isRefunded = invoice.status === "refunded" || invoice.status === "void";
              return (
                <MobileCard
                  key={String(invoice.id)}
                  title={String(tenant.name || "-")}
                  subtitle={<span className="font-mono">{invoiceNumberCell(invoice)}</span>}
                  badges={
                    <Badge variant={invoiceBadgeVariant(invoice.status)}>
                      {labels.status(invoice.status)}
                    </Badge>
                  }
                  fields={[
                    {
                      label: t("subscriptionInvoices.amount"),
                      value: (
                        <span className="font-semibold tabular-nums">
                          {formatAmount(
                            Number(invoice.amount || 0),
                            String(invoice.currency || REFERENCE_CURRENCY)
                          )}
                          {discountNote(invoice)}
                        </span>
                      ),
                    },
                    { label: t("subscriptionInvoices.plan"), value: labels.planName(plan) },
                    {
                      label: t("subscriptionInvoices.period"),
                      value: `${formatDate(invoice.period_start as string | null)} - ${formatDate(
                        invoice.period_end as string | null
                      )}`,
                    },
                    {
                      label: t("subscriptionInvoices.paidAt"),
                      value: formatDate(invoice.paid_at as string | null),
                    },
                  ]}
                  onActivate={superOnly.allowed ? () => handleOpenEdit(invoice) : undefined}
                  actions={
                    <>
                      {!isPaid && !isRefunded && (
                        <RowCheckbox
                          checked={selection.isSelected(String(invoice.id))}
                          onChange={() => selection.toggle(String(invoice.id))}
                          label={t("bulk.selectRow")}
                          disabled={!superOnly.allowed}
                        />
                      )}
                      <RowActions actions={invoiceActions(invoice)} />
                    </>
                  }
                />
              );
            })}
          </MobileCardList>
          <div className="hidden md:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <RowCheckbox
                      checked={unpaidIds.length > 0 && selection.selected.length === unpaidIds.length}
                      onChange={() => selection.toggleAll(unpaidIds)}
                      label={t("bulk.selectAll")}
                      disabled={!superOnly.allowed || unpaidIds.length === 0}
                    />
                  </TableHead>
                  <TableHead>{t("subscriptionInvoices.invoiceNumber")}</TableHead>
                  {columns.show("tenant") && <TableHead>{t("subscriptionInvoices.tenant")}</TableHead>}
                  {columns.show("plan") && <TableHead>{t("subscriptionInvoices.plan")}</TableHead>}
                  {columns.show("amount") && <TableHead>{t("subscriptionInvoices.amount")}</TableHead>}
                  {columns.show("status") && <TableHead>{t("subscriptionInvoices.status")}</TableHead>}
                  {columns.show("paymentMethod") && <TableHead>{t("subscriptionInvoices.paymentMethod")}</TableHead>}
                  {columns.show("paidAt") && <TableHead>{t("subscriptionInvoices.paidAt")}</TableHead>}
                  {columns.show("period") && <TableHead>{t("subscriptionInvoices.period")}</TableHead>}
                  <TableHead className="w-px text-end">{t("subscriptionInvoices.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoiceList.map((invoice) => {
                  const subscription = (invoice.subscription || {}) as Subscription;
                  const plan = (subscription.plan || {}) as Record<string, unknown>;
                  const tenant = (subscription.tenant || {}) as Record<string, unknown>;
                  const isPaid = invoice.status === "paid";
                  const isRefunded = invoice.status === "refunded" || invoice.status === "void";

                  return (
                    <TableRow
                      key={String(invoice.id)}
                      onActivate={superOnly.allowed ? () => handleOpenEdit(invoice) : undefined}
                    >
                      <TableCell>
                        {!isPaid && !isRefunded && (
                          <RowCheckbox
                            checked={selection.isSelected(String(invoice.id))}
                            onChange={() => selection.toggle(String(invoice.id))}
                            label={t("bulk.selectRow")}
                            disabled={!superOnly.allowed}
                          />
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono font-semibold">
                        {invoiceNumberCell(invoice)}
                      </TableCell>
                      {columns.show("tenant") && <TableCell>{String(tenant.name || "-")}</TableCell>}
                      {columns.show("plan") && <TableCell>{labels.planName(plan)}</TableCell>}
                      {columns.show("amount") && (
                        <TableCell>
                          {formatAmount(
                            Number(invoice.amount || 0),
                            String(invoice.currency || REFERENCE_CURRENCY)
                          )}
                          {discountNote(invoice)}
                        </TableCell>
                      )}
                      {columns.show("status") && (
                        <TableCell>
                          <Badge variant={invoiceBadgeVariant(invoice.status)}>
                      {labels.status(invoice.status)}
                          </Badge>
                        </TableCell>
                      )}
                      {columns.show("paymentMethod") && (
                        <TableCell>
                          {invoice.payment_method
                            ? labels.paymentMethod(invoice.payment_method)
                            : "-"}
                        </TableCell>
                      )}
                      {columns.show("paidAt") && (
                        <TableCell>
                          {formatDate(invoice.paid_at as string | null)}
                        </TableCell>
                      )}
                      {columns.show("period") && (
                        <TableCell className="text-sm">
                          {formatDate(invoice.period_start as string | null)}
                          {" - "}
                          {formatDate(invoice.period_end as string | null)}
                        </TableCell>
                      )}
                      <TableCell>
                        <RowActions actions={invoiceActions(invoice)} />
                      </TableCell>
                    </TableRow>
                  );
                })}
                {invoiceList.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.visibleCount} className="text-center py-12 text-gray-500 dark:text-gray-400">
                      {t("subscriptionInvoices.empty")}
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
            loadedCount={invoiceList.length}
          />
        </CardContent>
      </Card>

      {/* Bulk mark paid */}
      <Modal
        isOpen={bulkPaidOpen}
        onClose={() => setBulkPaidOpen(false)}
        title={t("bulk.markPaidTitle", { count: selection.selected.length })}
      >
        <div className="space-y-4">
          <Select
            name="bulk-payment-method"
            label={t("subscriptionInvoices.paymentMethodLabel")}
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            options={[
              { value: "cash", label: t("subscriptionInvoices.method.cash") },
              { value: "bank_transfer", label: t("subscriptionInvoices.method.bank_transfer") },
            ]}
          />
          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button variant="secondary" onClick={() => setBulkPaidOpen(false)}>
              {t("subscriptionInvoices.cancel")}
            </Button>
            <Button {...superOnly.button} onClick={handleBulkMarkPaid} isLoading={bulkBusy}>
              {t("subscriptionInvoices.confirmMarkPaid")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Mark Paid Modal */}
      <Modal
        isOpen={!!markPaidModal}
        onClose={handleCloseMarkPaid}
        title={t("subscriptionInvoices.markPaidTitle")}
      >
        <form onSubmit={handleSubmitMarkPaid} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("subscriptionInvoices.markPaidDescription", {
              invoiceNumber: markPaidModal?.invoice_number || "",
            })}
          </p>

          <Select
            name="payment-method"
            label={t("subscriptionInvoices.paymentMethodLabel")}
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            options={[
              { value: "cash", label: t("subscriptionInvoices.method.cash") },
              { value: "bank_transfer", label: t("subscriptionInvoices.method.bank_transfer") },
            ]}
          />
          <DateInput
            name="paid-at"
            label={t("subscriptionInvoices.paymentDate")}
            value={paidAt}
            max={todayIso()}
            onChange={(e) => setPaidAt(e.target.value)}
          />
          {emailToggle("mark-paid-send-email")}

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button
              variant="secondary"
              type="button"
              onClick={handleCloseMarkPaid}
            >
              {t("subscriptionInvoices.cancel")}
            </Button>
            <Button
  {...superOnly.button} type="submit" isLoading={markPaid.isPending}>
              {t("subscriptionInvoices.confirmMarkPaid")}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Invoice Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title={t("subscriptionInvoices.newInvoice")}>
        <div className="space-y-4">
          {/* Searchable: a plain select of every subscription on the platform
              is unusable once there are more than a screenful. */}
          <SearchableSelect
            label={t("subscriptionInvoices.subscription")}
            placeholder={t("subscriptionInvoices.selectSubscription")}
            value={createForm.subscription_id}
            onChange={handlePickSubscription}
            options={subscriptions.map((s) => {
              const tn = (s.tenant as Record<string, unknown>)?.name || s.tenant_name || s.id;
              const pl = s.plan ? labels.planName(s.plan) : s.plan_name || "";
              return {
                value: String(s.id),
                label: `${String(tn)}${pl ? ` — ${String(pl)}` : ""}`,
              };
            })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              name="create-amount"
              type="number"
              step="0.01"
              min="0"
              label={t("subscriptionInvoices.amountMajor")}
              value={createForm.amount}
              onChange={(e) => setCreateForm((p) => ({ ...p, amount: e.target.value }))}
            />
            <Select
              name="create-currency"
              label={t("subscriptionInvoices.currency")}
              value={createForm.currency}
              onChange={(e) => setCreateForm((p) => ({ ...p, currency: e.target.value }))}
              options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <DateInput
              name="create-period-start"
              label={t("subscriptionInvoices.periodStart")}
              value={createForm.period_start}
              onChange={(e) => setCreateForm((p) => ({ ...p, period_start: e.target.value }))}
            />
            <DateInput
              name="create-period-end"
              label={t("subscriptionInvoices.periodEnd")}
              value={createForm.period_end}
              onChange={(e) => setCreateForm((p) => ({ ...p, period_end: e.target.value }))}
            />
          </div>
          <Select
            name="create-status"
            label={t("subscriptionInvoices.status")}
            value={createForm.status}
            onChange={(e) => setCreateForm((p) => ({ ...p, status: e.target.value }))}
            options={[
              { value: "unpaid", label: t("subscriptionInvoices.unpaid") },
              { value: "paid", label: t("subscriptionInvoices.paid") },
            ]}
          />
          {createForm.status === "paid" && (
            <div className="grid grid-cols-2 gap-3">
              <Select
                name="create-payment-method"
                label={t("subscriptionInvoices.paymentMethodLabel")}
                value={createForm.payment_method}
                onChange={(e) => setCreateForm((p) => ({ ...p, payment_method: e.target.value }))}
                options={[
                  { value: "cash", label: t("subscriptionInvoices.method.cash") },
                  { value: "bank_transfer", label: t("subscriptionInvoices.method.bank_transfer") },
                ]}
              />
              <DateInput
                name="create-paid-at"
                label={t("subscriptionInvoices.paymentDate")}
                value={createForm.paid_at || todayIso()}
                max={todayIso()}
                onChange={(e) => setCreateForm((p) => ({ ...p, paid_at: e.target.value }))}
              />
            </div>
          )}
          {createForm.status === "paid" && emailToggle("create-send-email")}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t("subscriptionInvoices.cancel")}
            </Button>
            <Button
  {...superOnly.button} onClick={handleCreate} isLoading={createInvoice.isPending} disabled={!createForm.subscription_id || !createForm.amount}>
              {t("subscriptionInvoices.create")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit Invoice Modal */}
      <Modal isOpen={!!editInvoice} onClose={() => setEditInvoice(null)} title={t("subscriptionInvoices.editTitle")}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input
              name="edit-amount"
              type="number"
              step="0.01"
              min="0"
              label={t("subscriptionInvoices.amountMajor")}
              value={editForm.amount}
              onChange={(e) => setEditForm((p) => ({ ...p, amount: e.target.value }))}
            />
            <Select
              name="edit-currency"
              label={t("subscriptionInvoices.currency")}
              value={editForm.currency}
              onChange={(e) => setEditForm((p) => ({ ...p, currency: e.target.value }))}
              options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            />
          </div>
          <Select
            name="edit-status"
            label={t("subscriptionInvoices.status")}
            value={editForm.status}
            onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value }))}
            options={[
              { value: "unpaid", label: t("subscriptionInvoices.unpaid") },
              { value: "paid", label: t("subscriptionInvoices.paid") },
              { value: "refunded", label: t("subscriptionInvoices.refunded") },
              { value: "void", label: labels.status("void") },
            ]}
          />
          {editForm.status === "paid" && (
            <div className="grid grid-cols-2 gap-3">
              <Select
                name="edit-payment-method"
                label={t("subscriptionInvoices.paymentMethodLabel")}
                value={editForm.payment_method}
                onChange={(e) => setEditForm((p) => ({ ...p, payment_method: e.target.value }))}
                options={[
                  { value: "cash", label: t("subscriptionInvoices.method.cash") },
                  { value: "bank_transfer", label: t("subscriptionInvoices.method.bank_transfer") },
                ]}
              />
              <DateInput
                name="edit-paid-at"
                label={t("subscriptionInvoices.paymentDate")}
                value={editForm.paid_at || todayIso()}
                max={todayIso()}
                onChange={(e) => setEditForm((p) => ({ ...p, paid_at: e.target.value }))}
              />
            </div>
          )}
          {editForm.status === "paid" && editInvoice?.status !== "paid" && emailToggle("edit-send-email")}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setEditInvoice(null)}>
              {t("subscriptionInvoices.cancel")}
            </Button>
            <Button
  {...superOnly.button} onClick={handleSaveEdit} isLoading={updateInvoice.isPending}>
              {t("subscriptionInvoices.save")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation */}
      <Modal isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} title={t("subscriptionInvoices.delete")} size="sm">
        <p className="text-gray-600 dark:text-gray-400 mb-6 wrap-anywhere">
          {t("subscriptionInvoices.deleteConfirm", { invoiceNumber: String(deleteTarget?.invoice_number || "") })}
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            {t("subscriptionInvoices.cancel")}
          </Button>
          <Button
  {...superOnly.button} variant="danger" onClick={handleDelete} isLoading={deleteInvoice.isPending}>
            {t("subscriptionInvoices.delete")}
          </Button>
        </div>
      </Modal>

      {/* Refund Confirmation */}
      <Modal isOpen={!!refundTarget} onClose={() => setRefundTarget(null)} title={t("subscriptionInvoices.refund")} size="sm">
        <p className="text-gray-600 dark:text-gray-400 mb-4 wrap-anywhere">
          {refundTarget?.legal_number
            ? t("subscriptionInvoices.refundIssued", { invoiceNumber: String(refundTarget.legal_number) })
            : t("subscriptionInvoices.refundConfirm", { invoiceNumber: String(refundTarget?.invoice_number || "") })}
        </p>
        {Boolean(refundTarget?.legal_number) && (
          <div className="mb-6 space-y-3">
            <Input
              name="refund-reason"
              label={t("subscriptionInvoices.refundReason")}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
            />
            {emailToggle("refund-send-email")}
          </div>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setRefundTarget(null)}>
            {t("subscriptionInvoices.cancel")}
          </Button>
          <Button
  {...superOnly.button} variant="danger" onClick={handleRefund} isLoading={updateInvoice.isPending}>
            {t("subscriptionInvoices.refund")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
