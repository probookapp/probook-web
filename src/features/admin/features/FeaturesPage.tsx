"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Pencil, Globe, Trash2, Download, Lock, Settings2 } from "lucide-react";
import { ALL_FEATURE_KEYS } from "@/lib/feature-keys";
import { exportToCsv } from "@/lib/csv-export";
import {
  Button,
  Card,
  CardContent,
  Modal,
  Input,
  Badge,
  Textarea,
  Select,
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
import { useTableColumns } from "@/hooks/useTableColumns";
import {
  useAdminFeatures,
  useCreateFeature,
  useUpdateFeature,
  useDeleteFeature,
} from "./hooks/useFeatureFlags";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";
import { useAdminLabels } from "@/features/admin/hooks/useAdminLabels";
import { MobileCard, MobileCardList } from "@/features/admin/components/MobileCard";
import { ListSearch, matchesQuery } from "@/features/admin/components/ListSearch";

type Feature = Record<string, unknown>;
type Translations = Record<string, string>;

/**
 * Who a row lets in, as the gate in `src/lib/feature-gate.ts` decides it.
 *
 * - everyone: open to all clients — the offers it is linked to are ignored.
 * - plans: only the offers linked to it (plus trials and per-client exceptions).
 * - nobody: restricted with no offer linked, so no paying client has it.
 * - inert: a row the code never reads; it restricts nothing.
 * - unset: a module the code gates that has no row yet, so it is open to all.
 */
type Access = "everyone" | "plans" | "nobody" | "inert" | "unset";

const ACCESS_BADGE: Record<Access, "success" | "default" | "danger" | "warning"> = {
  everyone: "success",
  plans: "default",
  nobody: "danger",
  inert: "warning",
  unset: "success",
};

const planCount = (f: Feature) => ((f.plan_features || []) as unknown[]).length;

function accessOf(f: Feature): Access {
  if (f.missing) return "unset";
  if (!f.controls_access) return "inert";
  if (f.is_global) return "everyone";
  return planCount(f) > 0 ? "plans" : "nobody";
}

/** Gated modules first, in the order the code lists them; strays last. */
function moduleOrder(f: Feature): number {
  const i = (ALL_FEATURE_KEYS as readonly string[]).indexOf(String(f.key));
  return i < 0 ? ALL_FEATURE_KEYS.length : i;
}

interface FeatureFormState {
  key: string;
  name: string;
  name_fr: string;
  name_ar: string;
  description: string;
  description_fr: string;
  description_ar: string;
  is_global: boolean;
  /** À la carte price per month, in DZD. Empty means "not sold separately". */
  unit_price: string;
  plan_ids: string[];
}

const emptyForm: FeatureFormState = {
  key: "",
  name: "",
  name_fr: "",
  name_ar: "",
  description: "",
  description_fr: "",
  description_ar: "",
  is_global: true,
  unit_price: "",
  plan_ids: [],
};

function getTr(obj: unknown, key: string): string {
  if (obj && typeof obj === "object" && key in (obj as Translations)) {
    return (obj as Translations)[key] || "";
  }
  return "";
}

export function FeaturesPage() {
  const { t, i18n } = useTranslation("admin");
  const labels = useAdminLabels();

  // A feature's name and description, in the reader's language. The row is the
  // source of truth (an admin edits it here, and the pricing page and the offer
  // composer read the same translations); the bundle's name_/desc_ keys only
  // fill in where the row has nothing for this language.
  const featureText = (feature: Feature, kind: "name" | "desc"): string => {
    const base = String((kind === "name" ? feature.name : feature.description) || "");
    const translations = (kind === "name" ? feature.name_translations : feature.description_translations) as
      | Record<string, string>
      | null
      | undefined;
    const fromRow = labels.locale === "en" ? base : translations?.[labels.locale] || "";
    if (fromRow) return fromRow;
    const key = `features.${kind}_${String(feature.key || "")}`;
    return i18n.exists(key, { ns: "admin" }) ? t(key) : base;
  };
  const superOnly = useSuperAdminOnly();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingFeature, setEditingFeature] = useState<Feature | null>(null);
  const [deletingFeature, setDeletingFeature] = useState<Feature | null>(null);
  const [formData, setFormData] = useState<FeatureFormState>(emptyForm);
  const [search, setSearch] = useState("");

  const { data: features, isLoading } = useAdminFeatures();
  const createFeature = useCreateFeature();
  const updateFeature = useUpdateFeature();
  const deleteFeature = useDeleteFeature();

  const handleDelete = async () => {
    if (!deletingFeature) return;
    try {
      await deleteFeature.mutateAsync(String(deletingFeature.id));
    } catch {
      return;
    }
    setDeletingFeature(null);
  };

  // Creating a row is configuring a module the code already gates; a free key
  // made rows that restrict nothing (the old "quotes" one). It starts open to
  // all: restricting it before an offer carries it would cut every client off.
  const handleOpenCreate = (key?: string) => {
    const k = key ?? unconfiguredKeys[0] ?? "";
    const textIn = (lng: string, kind: "name" | "desc") => {
      const id = `features.${kind}_${k}`;
      return i18n.exists(id, { ns: "admin", lng }) ? i18n.getFixedT(lng, "admin")(id) : "";
    };
    setEditingFeature(null);
    setFormData({
      ...emptyForm,
      key: k,
      name: textIn("en", "name") || k,
      name_fr: textIn("fr", "name"),
      name_ar: textIn("ar", "name"),
      description: textIn("en", "desc"),
      description_fr: textIn("fr", "desc"),
      description_ar: textIn("ar", "desc"),
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (feature: Feature) => {
    setEditingFeature(feature);
    const planFeatures = (feature.plan_features || []) as Record<string, unknown>[];
    setFormData({
      key: String(feature.key || ""),
      name: String(feature.name || ""),
      name_fr: getTr(feature.name_translations, "fr"),
      name_ar: getTr(feature.name_translations, "ar"),
      description: String(feature.description || ""),
      description_fr: getTr(feature.description_translations, "fr"),
      description_ar: getTr(feature.description_translations, "ar"),
      is_global: Boolean(feature.is_global),
      unit_price:
        feature.unit_price == null ? "" : String(Number(feature.unit_price) / 100),
      plan_ids: planFeatures.map((pf) => String(pf.plan_id || "")),
    });
    setIsModalOpen(true);
  };

  const handleClose = () => {
    setIsModalOpen(false);
    setEditingFeature(null);
    setFormData(emptyForm);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nameTranslations: Translations = {};
    if (formData.name_fr) nameTranslations.fr = formData.name_fr;
    if (formData.name_ar) nameTranslations.ar = formData.name_ar;

    const descriptionTranslations: Translations = {};
    if (formData.description_fr) descriptionTranslations.fr = formData.description_fr;
    if (formData.description_ar) descriptionTranslations.ar = formData.description_ar;

    const input: Record<string, unknown> = {
      key: formData.key,
      name: formData.name,
      description: formData.description,
      name_translations: Object.keys(nameTranslations).length > 0 ? nameTranslations : null,
      description_translations: Object.keys(descriptionTranslations).length > 0 ? descriptionTranslations : null,
      is_global: formData.is_global,
      // Empty stays null rather than becoming zero: a module priced at nothing
      // would appear in the composer and be given away.
      unit_price:
        formData.unit_price.trim() === ""
          ? null
          : Math.round(parseFloat(formData.unit_price) * 100),
      plan_ids: formData.plan_ids,
    };

    try {
      if (editingFeature) {
        input.id = editingFeature.id;
        await updateFeature.mutateAsync(input);
      } else {
        await createFeature.mutateAsync(input);
      }
    } catch {
      // The admin error toast already says why; the form stays open to fix it.
      return;
    }
    handleClose();
  };

  // Restricting a module no offer carries would refuse it to every paying
  // client; it has to be linked to an offer on the Plans page first.
  const toggleBlocked = (feature: Feature) =>
    Boolean(feature.is_global) && planCount(feature) === 0;

  const handleToggleGlobal = async (feature: Feature) => {
    if (toggleBlocked(feature)) return;
    try {
      await updateFeature.mutateAsync({
        id: feature.id,
        is_global: !feature.is_global,
      });
    } catch {
      // Toasted already; the switch stays as it was.
    }
  };

  const updateField = <K extends keyof FeatureFormState>(
    field: K,
    value: FeatureFormState[K]
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  // Every module the code gates gets a row, even one nobody configured yet: a
  // module missing from this page used to be open to all without the page
  // saying so.
  const dbFeatures = (features || []) as Feature[];
  const configured = new Set(dbFeatures.map((f) => String(f.key)));
  const unconfiguredKeys = ALL_FEATURE_KEYS.filter((k) => !configured.has(k));
  const allFeatures = [
    ...dbFeatures,
    ...unconfiguredKeys.map((key): Feature => ({
      id: `unset:${key}`,
      key,
      name: "",
      missing: true,
      controls_access: true,
      is_global: true,
      plan_features: [],
    })),
  ].sort((a, b) => moduleOrder(a) - moduleOrder(b));
  const featureList = allFeatures.filter((f) => matchesQuery(search, f.key, f.name, featureText(f, "name")));

  const accessLabel = (f: Feature) => t(`features.access_${accessOf(f)}`);
  const accessHint = (f: Feature) => t(`features.access_${accessOf(f)}_hint`);

  const columns = useTableColumns<Feature>(
    "admin-features",
    [
      { key: "key", label: t("features.key"), hideable: false },
      { key: "name", label: t("features.name") },
      {
        key: "description",
        label: t("features.description"),
        isEmpty: (f) => !featureText(f, "desc"),
      },
      { key: "global", label: t("features.access") },
      {
        key: "plans",
        label: t("features.plans"),
        isEmpty: (f) => !((f.plan_features || []) as unknown[]).length,
      },
      { key: "actions", label: "", hideable: false },
    ],
    featureList
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  /**
   * The row's actions, shared by the table row and the phone card. The global
   * switch also sits in the table's "Global" column; the card has no such
   * column, and the menu keeps it reachable when that column is hidden.
   */
  const featureActions = (feature: Feature): RowAction[] => {
    const access = accessOf(feature);
    if (access === "unset") {
      return [
        {
          key: "configure",
          label: t("features.configure"),
          icon: Settings2,
          onSelect: () => handleOpenCreate(String(feature.key)),
          primary: true,
          disabled: !superOnly.allowed,
          disabledReason: superOnly.icon.title,
        },
      ];
    }
    const remove: RowAction = {
      key: "delete",
      label: t("features.delete"),
      icon: Trash2,
      onSelect: () => setDeletingFeature(feature),
      danger: true,
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    };
    if (access === "inert") return [{ ...remove, primary: true }];
    return [
    {
      key: "edit",
      label: t("common:buttons.edit"),
      icon: Pencil,
      onSelect: () => handleOpenEdit(feature),
      primary: true,
    },
    {
      key: "toggleGlobal",
      label: feature.is_global ? t("features.restrict") : t("features.open_to_all"),
      icon: feature.is_global ? Lock : Globe,
      onSelect: () => handleToggleGlobal(feature),
      disabled: !superOnly.allowed || updateFeature.isPending || toggleBlocked(feature),
      disabledReason: toggleBlocked(feature) ? t("features.restrict_needs_plan") : superOnly.icon.title,
    },
    remove,
  ];
  };

  /** The access badge; a switch on rows where flipping it means something. */
  const accessCell = (feature: Feature) => {
    const access = accessOf(feature);
    const badge = (
      <Badge variant={ACCESS_BADGE[access]} className="inline-flex items-center gap-1.5">
        {access === "plans" || access === "nobody" ? <Lock className="h-3 w-3" /> : <Globe className="h-3 w-3" />}
        {accessLabel(feature)}
      </Badge>
    );
    if (access === "inert" || access === "unset") {
      return <span title={accessHint(feature)} className="cursor-help">{badge}</span>;
    }
    const blocked = toggleBlocked(feature);
    return (
      <button
        type="button"
        onClick={() => handleToggleGlobal(feature)}
        disabled={!superOnly.allowed || updateFeature.isPending || blocked}
        title={
          !superOnly.allowed
            ? superOnly.icon.title
            : `${accessHint(feature)} ${blocked ? t("features.restrict_needs_plan") : feature.is_global ? t("features.click_restrict") : t("features.click_open")}`
        }
        className="rounded-full disabled:cursor-not-allowed"
      >
        {badge}
      </button>
    );
  };

  /** The offers a row is linked to — faded and struck while the row ignores them. */
  const plansCell = (feature: Feature) => {
    const planFeatures = (feature.plan_features || []) as Record<string, unknown>[];
    if (planFeatures.length === 0) {
      return <span className="text-gray-400 dark:text-gray-500">-</span>;
    }
    const ignored = accessOf(feature) === "everyone";
    return (
      <div
        className={`flex flex-wrap items-center gap-1 ${ignored ? "opacity-50" : ""}`}
        title={ignored ? t("features.plans_ignored") : undefined}
      >
        {planFeatures.map((pf) => {
          const plan = pf.plan as Record<string, unknown> | undefined;
          return (
            <Badge key={String(pf.id)} variant="default" className={ignored ? "line-through" : ""}>
              {plan?.name ? labels.planName(plan) : String(plan?.slug || "?")}
            </Badge>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("features.title")}
        subtitle={t("features.subtitle")}
        actions={
        <div className="flex flex-col gap-2 max-sm:w-full sm:flex-row sm:items-center">
          <ListSearch
            name="feature-search"
            value={search}
            onChange={setSearch}
            placeholder={t("features.searchPlaceholder")}
          />
          <ColumnPicker columns={columns} />
        </div>
        }
        secondaryActions={[
          {
            key: "export",
            label: t("features.exportCsv"),
            icon: Download,
            disabled: featureList.length === 0,
            onSelect: () =>
              exportToCsv(
                featureList,
                [
                  { header: t("features.key"), accessor: (r) => String(r.key ?? "") },
                  { header: t("features.name"), accessor: (r) => featureText(r, "name") },
                  { header: t("features.access"), accessor: (r) => accessLabel(r) },
                  {
                    header: t("features.plans"),
                    accessor: (r) =>
                      ((r.plan_features || []) as Record<string, unknown>[])
                        .map((pf) => (pf.plan ? labels.planName(pf.plan) : ""))
                        .join(" | "),
                  },
                ],
                "features"
              ),
          },
        ]}
        primaryAction={{
          label: t("features.create"),
          icon: Plus,
          onClick: () => handleOpenCreate(),
          ...(unconfiguredKeys.length === 0
            ? { disabled: true, disabledReason: t("features.all_configured") }
            : superOnly.button),
        }}
      />

      <Card>
        <CardContent className="p-0">
          <MobileCardList isEmpty={featureList.length === 0} emptyLabel={t("features.empty")}>
            {featureList.map((feature) => {
              const planFeatures = (feature.plan_features || []) as Record<string, unknown>[];
              return (
                <MobileCard
                  key={String(feature.id)}
                  title={featureText(feature, "name")}
                  subtitle={<span className="font-mono text-xs">{String(feature.key || "")}</span>}
                  badges={
                    <Badge variant={ACCESS_BADGE[accessOf(feature)]}>{accessLabel(feature)}</Badge>
                  }
                  fields={[
                    {
                      label: t("features.plans"),
                      value:
                        planFeatures.length > 0
                          ? planFeatures
                              .map((pf) => {
                                const plan = pf.plan as Record<string, unknown> | undefined;
                                return plan?.name ? labels.planName(plan) : String(plan?.slug || "?");
                              })
                              .join(", ") +
                            (accessOf(feature) === "everyone" ? ` (${t("features.plans_ignored")})` : "")
                          : "-",
                    },
                  ]}
                  onActivate={feature.missing || !feature.controls_access ? undefined : () => handleOpenEdit(feature)}
                  actions={<RowActions actions={featureActions(feature)} />}
                />
              );
            })}
          </MobileCardList>
          <div className="hidden md:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("features.key")}</TableHead>
                  {columns.show("name") && <TableHead>{t("features.name")}</TableHead>}
                  {columns.show("description") && <TableHead className="hidden md:table-cell">{t("features.description")}</TableHead>}
                  {columns.show("global") && <TableHead>{t("features.access")}</TableHead>}
                  {columns.show("plans") && <TableHead className="hidden lg:table-cell">{t("features.plans")}</TableHead>}
                  <TableHead className="w-px text-end">{t("features.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {featureList.map((feature) => {
                  return (
                    <TableRow
                      key={String(feature.id)}
                      onActivate={feature.missing || !feature.controls_access ? undefined : () => handleOpenEdit(feature)}
                    >
                      <TableCell className="font-mono text-xs text-gray-900 dark:text-gray-100">
                        {String(feature.key || "")}
                      </TableCell>
                      {columns.show("name") && (
                      <TableCell className="text-gray-900 dark:text-gray-100">
                        {featureText(feature, "name")}
                      </TableCell>
                      )}
                      {columns.show("description") && (
                      <TableCell className="text-gray-500 dark:text-gray-400 hidden md:table-cell max-w-xs">
                        <span
                          className="block truncate cursor-help"
                          title={featureText(feature, "desc")}
                        >
                          {featureText(feature, "desc") || "-"}
                        </span>
                      </TableCell>
                      )}
                      {columns.show("global") && <TableCell>{accessCell(feature)}</TableCell>}
                      {columns.show("plans") && (
                      <TableCell className="hidden lg:table-cell">{plansCell(feature)}</TableCell>
                      )}
                      <TableCell>
                        <RowActions actions={featureActions(feature)} />
                      </TableCell>
                    </TableRow>
                  );
                })}
                {featureList.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.visibleCount} className="text-center text-gray-500 dark:text-gray-400 py-8">
                      {t("features.empty")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Delete confirmation Modal */}
      <Modal
        isOpen={!!deletingFeature}
        onClose={() => setDeletingFeature(null)}
        title={t("features.delete_title")}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t(
              deletingFeature && !deletingFeature.controls_access
                ? "features.delete_confirm_inert"
                : "features.delete_confirm",
              { name: deletingFeature ? featureText(deletingFeature, "name") || String(deletingFeature.key || "") : "" }
            )}
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setDeletingFeature(null)}>
              {t("features.cancel")}
            </Button>
            <Button
  {...superOnly.button} variant="danger" onClick={handleDelete} isLoading={deleteFeature.isPending}>
              {t("features.delete")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Create/Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={handleClose}
        title={
          editingFeature
            ? t("features.edit_title")
            : t("features.create_title")
        }
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {editingFeature ? (
              <Input name="feature-key" label={t("features.key")} value={formData.key} disabled readOnly />
            ) : (
              <Select
                name="feature-key"
                label={t("features.key")}
                value={formData.key}
                onChange={(e) => handleOpenCreate(e.target.value)}
                options={unconfiguredKeys.map((k) => ({ value: k, label: k }))}
                required
              />
            )}
            <Input
              name="feature-name"
              label={`${t("features.name")} (EN)`}
              value={formData.name}
              onChange={(e) => updateField("name", e.target.value)}
              required
              placeholder="e.g., POS Module"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              name="feature-name-fr"
              label={`${t("features.name")} (FR)`}
              value={formData.name_fr}
              onChange={(e) => updateField("name_fr", e.target.value)}
              placeholder="ex: Module Caisse"
            />
            <Input
              name="feature-name-ar"
              label={`${t("features.name")} (AR)`}
              value={formData.name_ar}
              onChange={(e) => updateField("name_ar", e.target.value)}
              placeholder="مثال: وحدة نقطة البيع"
              dir="rtl"
            />
          </div>

          <Textarea
            name="feature-description"
            label={`${t("features.description")} (EN)`}
            value={formData.description}
            onChange={(e) => updateField("description", e.target.value)}
            rows={2}
            placeholder={t("features.description_placeholder")}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Textarea
              name="feature-description-fr"
              label={`${t("features.description")} (FR)`}
              value={formData.description_fr}
              onChange={(e) => updateField("description_fr", e.target.value)}
              rows={2}
              placeholder="Description de la fonctionnalité"
            />
            <Textarea
              name="feature-description-ar"
              label={`${t("features.description")} (AR)`}
              value={formData.description_ar}
              onChange={(e) => updateField("description_ar", e.target.value)}
              rows={2}
              placeholder="وصف الميزة"
              dir="rtl"
            />
          </div>

          <div>
            <Input
              name="feature-unit-price"
              type="number"
              min="0"
              step="1"
              label={t("features.unitPrice")}
              value={formData.unit_price}
              onChange={(e) => updateField("unit_price", e.target.value)}
              placeholder={t("features.unitPricePlaceholder")}
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t("features.unitPriceHelp")}
            </p>
          </div>

          {editingFeature ? (
            <div>
              <label className="flex items-center gap-2 cursor-pointer has-disabled:cursor-not-allowed">
                <input
                  type="checkbox"
                  name="feature-open-to-all"
                  checked={formData.is_global}
                  disabled={formData.is_global && formData.plan_ids.length === 0}
                  onChange={(e) => updateField("is_global", e.target.checked)}
                  className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">
                  {t("features.global_toggle")}
                </span>
              </label>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {formData.is_global && formData.plan_ids.length === 0
                  ? t("features.restrict_needs_plan")
                  : t("features.global_toggle_help")}
              </p>
            </div>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400">{t("features.created_open")}</p>
          )}

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button variant="secondary" type="button" onClick={handleClose}>
              {t("features.cancel")}
            </Button>
            <Button
              type="submit"
              isLoading={createFeature.isPending || updateFeature.isPending}
            >
              {editingFeature
                ? t("features.update")
                : t("features.create")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
