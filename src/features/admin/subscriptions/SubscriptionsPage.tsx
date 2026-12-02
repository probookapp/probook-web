"use client";

import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, getLocale } from "@/lib/utils";
import { Search, RefreshCw, XCircle, Pencil, Download, Plus } from "lucide-react";
import { exportToCsv } from "@/lib/csv-export";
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
  Input,
  DateInput,
  Badge,
  Select,
  SearchableSelect,
  PageHeader,
  RowActions,
  type RowAction,
  ColumnPicker,
} from "@/components/ui";
import { LoadMoreSentinel } from "@/components/shared/LoadMoreSentinel";
import { useTableColumns } from "@/hooks/useTableColumns";
import {
  useAdminSubscriptionsInfinite,
  useRenewSubscription,
  useCancelSubscription,
  useUpdateSubscription,
  useCreateSubscription,
} from "./hooks/useSubscriptions";
import { useAdminPlans } from "@/features/admin/plans/hooks/usePlans";
import { useAdminTenants } from "@/features/admin/tenants/hooks/useTenants";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";
import { useAdminLabels } from "@/features/admin/hooks/useAdminLabels";
import { MobileCard, MobileCardList } from "@/features/admin/components/MobileCard";
import { useFilterFromUrl } from "@/hooks/useFilterFromUrl";

type Subscription = Record<string, unknown>;
type PlanPrice = { currency: string; monthly_price: number; yearly_price: number };
type PlanOption = {
  id: string;
  name?: string;
  name_translations?: unknown;
  slug?: string;
  currency?: string;
  monthly_price?: number;
  yearly_price?: number;
  prices?: PlanPrice[];
};
type TenantOption = { id: string; name?: string; slug?: string };

const EMPTY_CREATE_FORM = {
  tenant_id: "",
  plan_id: "",
  billing_cycle: "yearly",
  currency: "",
  price: "",
  current_period_end: "",
  create_invoice: true,
};

// The list route returns Prisma rows (snake-cased): the plan is a nested object
// and the period/price columns live under current_period_* / price_at_purchase.
// Reading `plan`/`period_*`/`price` directly printed "[object Object]" and "-".
// The plan name itself is resolved in the component (planNameOf), in the
// reader's language.
function periodStartOf(sub: Subscription) {
  return sub.current_period_start ?? sub.period_start;
}
function periodEndOf(sub: Subscription) {
  return sub.current_period_end ?? sub.period_end;
}
function priceOf(sub: Subscription) {
  return sub.price_at_purchase ?? sub.price;
}

function getStatusVariant(status: string): "success" | "warning" | "danger" | "default" {
  switch (status) {
    case "active":
      return "success";
    case "pending":
      return "warning";
    case "expired":
    case "suspended":
      return "danger";
    case "cancelled":
      return "default";
    default:
      return "default";
  }
}

export function SubscriptionsPage() {
  const { t } = useTranslation("admin");
  const labels = useAdminLabels();
  const planNameOf = (sub: Subscription): string =>
    sub.plan ? labels.planName(sub.plan) : String(sub.plan_name || "-");
  const superOnly = useSuperAdminOnly();
  const [statusFilter, setStatusFilter] = useState("");
  useFilterFromUrl("status", ["active", "pending", "expired", "suspended", "cancelled"], setStatusFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const [renewConfirmId, setRenewConfirmId] = useState<string | null>(null);
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null);
  const [editSub, setEditSub] = useState<Subscription | null>(null);
  const [editForm, setEditForm] = useState({ plan_id: "", billing_cycle: "yearly", status: "active", current_period_end: "", price: "" });
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE_FORM);

  // Status is forwarded to the route's server-side filter; the route has no
  // search filter, so the search box filters client-side over loaded pages.
  const {
    data: subscriptionPages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useAdminSubscriptionsInfinite(statusFilter || undefined);
  const subscriptions = useMemo(() => {
    const rows = subscriptionPages?.pages.flatMap((page) => page.data);
    if (!rows || !searchQuery) return rows;
    const search = searchQuery.toLowerCase();
    return rows.filter((s) => {
      const tenantName = String(
        (s.tenant as Record<string, unknown>)?.name || s.tenant_name || ""
      ).toLowerCase();
      return tenantName.includes(search);
    });
  }, [subscriptionPages, searchQuery]);
  const loadedCount = subscriptionPages?.pages.reduce((sum, page) => sum + page.data.length, 0) ?? 0;
  const { data: plansData } = useAdminPlans();
  const plans = (plansData || []) as unknown as PlanOption[];
  // Only fetched once the create modal opens — the picker is its only consumer.
  const { data: tenantsData } = useAdminTenants(undefined, { enabled: createOpen });
  const tenants = (tenantsData || []) as unknown as TenantOption[];
  const renewSubscription = useRenewSubscription();
  const cancelSubscription = useCancelSubscription();
  const updateSubscription = useUpdateSubscription();
  const createSubscription = useCreateSubscription();

  const createPlan = plans.find((p) => p.id === createForm.plan_id);
  // Currencies the selected plan can be sold in: its own plus any per-currency
  // price rows.
  const createCurrencies: string[] = createPlan
    ? [
        ...new Set(
          [
            createPlan.currency,
            ...(createPlan.prices || []).map((p) => p.currency),
          ].filter(Boolean) as string[]
        ),
      ]
    : [];
  // List price for the current plan/cycle/currency, shown as the placeholder so
  // leaving the override empty is visibly "charge the list price".
  const createPriceRow = (createPlan?.prices || []).find(
    (p) => p.currency === createForm.currency
  );
  const createListCentimes =
    createForm.billing_cycle === "monthly"
      ? createPriceRow?.monthly_price ?? createPlan?.monthly_price
      : createPriceRow?.yearly_price ?? createPlan?.yearly_price;
  const createListPrice = createListCentimes == null ? null : createListCentimes / 100;

  const handleRenew = async (id: string) => {
    try {
      await renewSubscription.mutateAsync({ id, input: {} });
    } catch {
      // The admin error toast already says why; the dialog stays open.
      return;
    }
    setRenewConfirmId(null);
  };

  const handleCancel = async (id: string) => {
    try {
      await cancelSubscription.mutateAsync(id);
    } catch {
      return;
    }
    setCancelConfirmId(null);
  };

  const handleOpenEdit = (sub: Subscription) => {
    setEditSub(sub);
    setEditForm({
      plan_id: String(sub.plan_id || ""),
      billing_cycle: String(sub.billing_cycle || "yearly"),
      status: String(sub.status || "active"),
      current_period_end: periodEndOf(sub)
        ? new Date(String(periodEndOf(sub))).toISOString().slice(0, 10)
        : "",
      price: priceOf(sub) != null ? String(Number(priceOf(sub)) / 100) : "",
    });
  };

  const handleSaveEdit = async () => {
    if (!editSub) return;
    try {
      await updateSubscription.mutateAsync({
        id: String(editSub.id),
        input: {
          plan_id: editForm.plan_id || undefined,
          billing_cycle: editForm.billing_cycle,
          status: editForm.status,
          current_period_end: editForm.current_period_end || undefined,
          // Currency units in the field, centimes on the row. 0 records a
          // complimentary subscription, which stays out of MRR.
          price_at_purchase:
            editForm.price.trim() !== "" ? Math.round(Number(editForm.price) * 100) : undefined,
        },
      });
    } catch {
      return;
    }
    setEditSub(null);
  };

  const handleOpenCreate = () => {
    setCreateForm(EMPTY_CREATE_FORM);
    createSubscription.reset();
    setCreateOpen(true);
  };

  const handleSelectCreatePlan = (planId: string) => {
    const plan = plans.find((p) => p.id === planId);
    setCreateForm((prev) => ({
      ...prev,
      plan_id: planId,
      // Reset the currency to the plan's own whenever the plan changes, so the
      // price we resolve server-side always has a matching price row.
      currency: plan?.currency || "",
    }));
  };

  const handleCreate = async () => {
    if (!createForm.tenant_id || !createForm.plan_id) return;
    const priceOverride = createForm.price.trim();
    try {
      await createSubscription.mutateAsync({
        tenant_id: createForm.tenant_id,
        plan_id: createForm.plan_id,
        billing_cycle: createForm.billing_cycle,
        currency: createForm.currency || undefined,
        // Entered in currency units, stored in centimes like every other price.
        price: priceOverride ? Math.round(Number(priceOverride) * 100) : undefined,
        current_period_end: createForm.current_period_end || undefined,
        create_invoice: createForm.create_invoice,
      });
      setCreateOpen(false);
    } catch {
      // Message is rendered from the mutation's error state; keep the form open.
    }
  };

  const columns = useTableColumns(
    "admin-subscriptions",
    [
      { key: "tenant", label: t("subscriptions.tenant"), hideable: false },
      { key: "plan", label: t("subscriptions.plan") },
      { key: "status", label: t("subscriptions.status") },
      { key: "billingCycle", label: t("subscriptions.billingCycle") },
      { key: "period", label: t("subscriptions.period") },
      { key: "price", label: t("subscriptions.price") },
      { key: "actions", label: "", hideable: false },
    ],
    subscriptions as Subscription[] | undefined
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  const subList = (subscriptions || []) as Subscription[];

  /** The row's actions, shared by the table row and the phone card. */
  const subscriptionActions = (sub: Subscription): RowAction[] => [
    {
      key: "edit",
      label: t("subscriptions.edit"),
      icon: Pencil,
      onSelect: () => handleOpenEdit(sub),
      primary: true,
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    },
    {
      key: "renew",
      label: t("subscriptions.renew"),
      icon: RefreshCw,
      onSelect: () => setRenewConfirmId(String(sub.id)),
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    },
    {
      key: "cancel",
      label: t("subscriptions.cancel"),
      icon: XCircle,
      onSelect: () => setCancelConfirmId(String(sub.id)),
      danger: true,
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("subscriptions.title")}
        subtitle={t("subscriptions.subtitle")}
        secondaryActions={[
          {
            key: "export",
            label: t("subscriptions.exportCsv"),
            icon: Download,
            disabled: subList.length === 0,
            onSelect: () =>
              exportToCsv(
                subList,
                [
                  { header: t("subscriptions.tenant"), accessor: (r) => String((r.tenant as Record<string, unknown>)?.name ?? r.tenant_name ?? "") },
                  { header: t("subscriptions.plan"), accessor: (r) => planNameOf(r) },
                  { header: t("subscriptions.status"), accessor: (r) => (r.status ? labels.status(r.status) : "") },
                  { header: t("subscriptions.billingCycle"), accessor: (r) => (r.billing_cycle ? labels.billingCycle(r.billing_cycle) : "") },
                  { header: t("subscriptions.price"), accessor: (r) => (priceOf(r) != null ? Number(priceOf(r)) / 100 : "") },
                ],
                "subscriptions"
              ),
          },
        ]}
        primaryAction={{ label: t("subscriptions.create"), icon: Plus, onClick: handleOpenCreate, ...superOnly.button }}
      />

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t("subscriptions.list")}</CardTitle>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <ColumnPicker columns={columns} />
              <Select
                name="status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full sm:w-40"
                options={[
                  { value: "", label: t("subscriptions.allStatuses") },
                  { value: "active", label: t("subscriptions.active") },
                  { value: "pending", label: t("subscriptions.pending") },
                  { value: "expired", label: t("subscriptions.expired") },
                  { value: "suspended", label: t("subscriptions.suspended") },
                  { value: "cancelled", label: t("subscriptions.cancelled") },
                ]}
              />
              <div className="relative w-full sm:w-56">
                <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  name="subscription-search"
                  placeholder={t("subscriptions.searchPlaceholder")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  autoComplete="off"
                  className="ps-9"
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {/* Mobile card view */}
          <MobileCardList isEmpty={subList.length === 0} emptyLabel={t("subscriptions.noSubscriptions")}>
            {subList.map((sub) => (
              <MobileCard
                key={String(sub.id)}
                title={String((sub.tenant as Record<string, unknown>)?.name || sub.tenant_name || "-")}
                subtitle={planNameOf(sub)}
                badges={
                  <Badge variant={getStatusVariant(String(sub.status || ""))}>
                    {labels.status(sub.status)}
                  </Badge>
                }
                fields={[
                  {
                    label: t("subscriptions.price"),
                    value: (
                      <span className="font-semibold tabular-nums">
                        {priceOf(sub) != null
                          ? (Number(priceOf(sub)) / 100).toLocaleString(getLocale()) +" " + String(sub.currency || "")
                          : "-"}
                      </span>
                    ),
                  },
                  { label: t("subscriptions.billingCycle"), value: labels.billingCycle(sub.billing_cycle) },
                  {
                    label: t("subscriptions.period"),
                    value:
                      periodStartOf(sub) && periodEndOf(sub)
                        ? `${formatDate(String(periodStartOf(sub)))} - ${formatDate(String(periodEndOf(sub)))}`
                        : "-",
                  },
                ]}
                onActivate={superOnly.allowed ? () => handleOpenEdit(sub) : undefined}
                actions={<RowActions actions={subscriptionActions(sub)} />}
              />
            ))}
          </MobileCardList>

          {/* Desktop table view */}
          <div className="hidden md:block overflow-x-auto">
            <Table className="min-w-225">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("subscriptions.tenant")}</TableHead>
                  {columns.show("plan") && <TableHead>{t("subscriptions.plan")}</TableHead>}
                  {columns.show("status") && <TableHead>{t("subscriptions.status")}</TableHead>}
                  {columns.show("billingCycle") && <TableHead>{t("subscriptions.billingCycle")}</TableHead>}
                  {columns.show("period") && <TableHead>{t("subscriptions.period")}</TableHead>}
                  {columns.show("price") && <TableHead>{t("subscriptions.price")}</TableHead>}
                  <TableHead className="w-px text-end">{t("subscriptions.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {subList.length > 0 ? (
                  subList.map((sub) => (
                    <TableRow
                      key={String(sub.id)}
                      onActivate={superOnly.allowed ? () => handleOpenEdit(sub) : undefined}
                    >
                      <TableCell className="font-medium text-gray-900 dark:text-gray-100">
                        {String(
                          (sub.tenant as Record<string, unknown>)?.name ||
                          sub.tenant_name ||
                          "-"
                        )}
                      </TableCell>
                      {columns.show("plan") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {planNameOf(sub)}
                        </TableCell>
                      )}
                      {columns.show("status") && (
                        <TableCell>
                          <Badge variant={getStatusVariant(String(sub.status || ""))}>
                            {labels.status(sub.status)}
                          </Badge>
                        </TableCell>
                      )}
                      {columns.show("billingCycle") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {labels.billingCycle(sub.billing_cycle)}
                        </TableCell>
                      )}
                      {columns.show("period") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {periodStartOf(sub) && periodEndOf(sub)
                            ? `${formatDate(String(periodStartOf(sub)))} - ${formatDate(String(periodEndOf(sub)))}`
                            : "-"}
                        </TableCell>
                      )}
                      {columns.show("price") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {priceOf(sub) != null
                            ? (Number(priceOf(sub)) / 100).toLocaleString(getLocale()) +" " + String(sub.currency || "")
                            : "-"}
                        </TableCell>
                      )}
                      <TableCell>
                        <RowActions actions={subscriptionActions(sub)} />
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={columns.visibleCount} className="text-center text-gray-500 dark:text-gray-400 py-8">
                      {t("subscriptions.noSubscriptions")}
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
            loadedCount={loadedCount}
          />
        </CardContent>
      </Card>

      {/* Create Subscription (no tenant request needed) */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("subscriptions.createTitle")}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("subscriptions.createDescription")}
          </p>
          <SearchableSelect
            label={t("subscriptions.tenant")}
            placeholder={t("subscriptions.selectTenant")}
            value={createForm.tenant_id}
            onChange={(value) => setCreateForm((p) => ({ ...p, tenant_id: value }))}
            options={tenants.map((tn) => ({
              value: tn.id,
              label: String(tn.name || tn.slug || tn.id),
            }))}
          />
          <Select
            name="create-plan"
            label={t("subscriptions.plan")}
            value={createForm.plan_id}
            onChange={(e) => handleSelectCreatePlan(e.target.value)}
            options={[
              { value: "", label: t("subscriptions.selectPlan") },
              ...plans.map((pl) => ({ value: pl.id, label: pl.name ? labels.localized(pl.name, pl.name_translations) : String(pl.slug || pl.id) })),
            ]}
          />
          <Select
            name="create-cycle"
            label={t("subscriptions.billingCycle")}
            value={createForm.billing_cycle}
            onChange={(e) => setCreateForm((p) => ({ ...p, billing_cycle: e.target.value }))}
            options={[
              { value: "monthly", label: t("subscriptions.monthly") },
              { value: "yearly", label: t("subscriptions.yearly") },
            ]}
          />
          {createCurrencies.length > 1 && (
            <Select
              name="create-currency"
              label={t("subscriptions.currency")}
              value={createForm.currency}
              onChange={(e) => setCreateForm((p) => ({ ...p, currency: e.target.value }))}
              options={createCurrencies.map((c) => ({ value: c, label: c }))}
            />
          )}
          <Input
            name="create-price"
            type="number"
            min={0}
            step="0.01"
            label={t("subscriptions.priceOverride")}
            placeholder={
              createListPrice != null
                ? `${createListPrice.toLocaleString(getLocale())} ${createForm.currency || ""}`.trim()
                : undefined
            }
            value={createForm.price}
            onChange={(e) => setCreateForm((p) => ({ ...p, price: e.target.value }))}
          />
          <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("subscriptions.compNoInvoice")}</p>
          <DateInput
            name="create-period-end"
            label={t("subscriptions.periodEndOptional")}
            value={createForm.current_period_end}
            onChange={(e) => setCreateForm((p) => ({ ...p, current_period_end: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              name="create-invoice"
              className="h-4 w-4 rounded border-gray-300 text-primary-600"
              checked={createForm.create_invoice}
              onChange={(e) => setCreateForm((p) => ({ ...p, create_invoice: e.target.checked }))}
            />
            {t("subscriptions.createInvoice")}
          </label>
          {createSubscription.isError && (
            <p className="text-sm text-red-600 dark:text-red-400">
              {t("subscriptions.createError")}
            </p>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t("subscriptions.cancel")}
            </Button>
            <Button
              {...superOnly.button}
              onClick={handleCreate}
              disabled={!createForm.tenant_id || !createForm.plan_id}
              isLoading={createSubscription.isPending}
            >
              {t("subscriptions.createConfirm")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit Subscription */}
      <Modal
        isOpen={!!editSub}
        onClose={() => setEditSub(null)}
        title={t("subscriptions.editTitle")}
        size="sm"
      >
        <div className="space-y-4">
          <Select
            name="edit-plan"
            label={t("subscriptions.plan")}
            value={editForm.plan_id}
            onChange={(e) => setEditForm((p) => ({ ...p, plan_id: e.target.value }))}
            options={plans.map((pl) => ({ value: pl.id, label: pl.name ? labels.localized(pl.name, pl.name_translations) : String(pl.slug || pl.id) }))}
          />
          <Select
            name="edit-cycle"
            label={t("subscriptions.billingCycle")}
            value={editForm.billing_cycle}
            onChange={(e) => setEditForm((p) => ({ ...p, billing_cycle: e.target.value }))}
            options={[
              { value: "monthly", label: t("subscriptions.monthly") },
              { value: "yearly", label: t("subscriptions.yearly") },
            ]}
          />
          <Select
            name="edit-status"
            label={t("subscriptions.status")}
            value={editForm.status}
            onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value }))}
            options={[
              { value: "active", label: t("subscriptions.active") },
              { value: "pending", label: t("subscriptions.pending") },
              { value: "expired", label: t("subscriptions.expired") },
              { value: "suspended", label: t("subscriptions.suspended") },
              { value: "cancelled", label: t("subscriptions.cancelled") },
            ]}
          />
          <Input
            name="edit-price"
            type="number"
            min={0}
            step="0.01"
            label={`${t("subscriptions.price")} (${String(editSub?.currency || "")})`}
            value={editForm.price}
            onChange={(e) => setEditForm((p) => ({ ...p, price: e.target.value }))}
          />
          <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("subscriptions.priceCompHint")}</p>
          <DateInput
            name="edit-period-end"
            label={t("subscriptions.periodEnd")}
            value={editForm.current_period_end}
            onChange={(e) => setEditForm((p) => ({ ...p, current_period_end: e.target.value }))}
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setEditSub(null)}>
              {t("subscriptions.cancel")}
            </Button>
            <Button
  {...superOnly.button} onClick={handleSaveEdit} isLoading={updateSubscription.isPending}>
              {t("subscriptions.save")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Renew Confirmation */}
      <Modal
        isOpen={!!renewConfirmId}
        onClose={() => setRenewConfirmId(null)}
        title={t("subscriptions.confirmRenewalTitle")}
        size="sm"
      >
        <p className="text-gray-600 dark:text-gray-400 mb-6 wrap-anywhere">
          {t("subscriptions.confirmRenewalMessage")}
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setRenewConfirmId(null)}>
            {t("subscriptions.cancel")}
          </Button>
          <Button
            {...superOnly.button}
            onClick={() => renewConfirmId && handleRenew(renewConfirmId)}
            isLoading={renewSubscription.isPending}
          >
            {t("subscriptions.renew")}
          </Button>
        </div>
      </Modal>

      {/* Cancel Confirmation */}
      <Modal
        isOpen={!!cancelConfirmId}
        onClose={() => setCancelConfirmId(null)}
        title={t("subscriptions.confirmCancellationTitle")}
        size="sm"
      >
        <p className="text-gray-600 dark:text-gray-400 mb-6 wrap-anywhere">
          {t("subscriptions.confirmCancellationMessage")}
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setCancelConfirmId(null)}>
            {t("subscriptions.keepActive")}
          </Button>
          <Button
            {...superOnly.button}
            variant="danger"
            onClick={() => cancelConfirmId && handleCancel(cancelConfirmId)}
            isLoading={cancelSubscription.isPending}
          >
            {t("subscriptions.cancelSubscription")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
