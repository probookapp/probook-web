"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Pencil, Trash2, Download } from "lucide-react";
import { exportToCsv } from "@/lib/csv-export";
import { formatDate } from "@/lib/utils";
import {
  Button,
  Card,
  CardContent,
  Modal,
  Input,
  Badge,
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
  useAdminAnnouncements,
  useCreateAnnouncement,
  useUpdateAnnouncement,
  useDeleteAnnouncement,
} from "./hooks/useAnnouncements";
import { useAdminTenants } from "@/features/admin/tenants/hooks/useTenants";
import { useAdminPlans } from "@/features/admin/plans/hooks/usePlans";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";
import { useAdminLabels } from "@/features/admin/hooks/useAdminLabels";
import { MobileCard, MobileCardList } from "@/features/admin/components/MobileCard";
import { RichTextEditor } from "@/components/ui/RichTextEditorLazy";
import { ListSearch, matchesQuery } from "@/features/admin/components/ListSearch";

type Announcement = Record<string, unknown>;
type NamedOption = { id: string; name?: string; slug?: string };

interface AnnouncementFormState {
  title: string;
  body: string;
  body_html: string;
  target_type: string;
  target_id: string;
  published_at: string;
  expires_at: string;
}

const emptyForm: AnnouncementFormState = {
  title: "",
  body: "",
  body_html: "",
  target_type: "all",
  target_id: "",
  published_at: "",
  expires_at: "",
};

/** An instant as a datetime-local value in the admin's own time zone. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AnnouncementsPage() {
  const { t } = useTranslation("admin");
  const labels = useAdminLabels();
  const superOnly = useSuperAdminOnly();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [formData, setFormData] = useState<AnnouncementFormState>(emptyForm);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const { data: announcements, isLoading } = useAdminAnnouncements();
  const createAnnouncement = useCreateAnnouncement();
  const updateAnnouncement = useUpdateAnnouncement();
  const deleteAnnouncement = useDeleteAnnouncement();

  const { data: tenantsData } = useAdminTenants();
  const { data: plansData } = useAdminPlans();
  const tenants = (tenantsData || []) as unknown as NamedOption[];
  const plans = (plansData || []) as unknown as NamedOption[];

  const handleOpenCreate = () => {
    setEditingAnnouncement(null);
    setFormData(emptyForm);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (announcement: Announcement) => {
    setEditingAnnouncement(announcement);
    setFormData({
      title: String(announcement.title || ""),
      body: String(announcement.body || ""),
      body_html: String(announcement.body_html || ""),
      target_type: String(announcement.target_type || "all"),
      target_id: String(announcement.target_id || ""),
      published_at: announcement.published_at ? toLocalInput(String(announcement.published_at)) : "",
      expires_at: announcement.expires_at ? toLocalInput(String(announcement.expires_at)) : "",
    });
    setIsModalOpen(true);
  };

  const handleClose = () => {
    setIsModalOpen(false);
    setEditingAnnouncement(null);
    setFormData(emptyForm);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: Record<string, unknown> = {
      title: formData.title,
      body: formData.body,
      body_html: formData.body_html || null,
      target_type: formData.target_type,
      target_id: formData.target_id || null,
      // The field holds the admin's local time; sent as an instant so the
      // server does not read it as UTC (an hour off in Algiers).
      published_at: formData.published_at ? new Date(formData.published_at).toISOString() : null,
      expires_at: formData.expires_at ? new Date(formData.expires_at).toISOString() : null,
    };

    try {
      if (editingAnnouncement) {
        input.id = editingAnnouncement.id;
        await updateAnnouncement.mutateAsync(input);
      } else {
        await createAnnouncement.mutateAsync(input);
      }
    } catch {
      // The admin error toast already says why; the form stays open to fix it.
      return;
    }
    handleClose();
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAnnouncement.mutateAsync(id);
    } catch {
      return;
    }
    setDeleteConfirmId(null);
  };

  const updateField = (field: keyof AnnouncementFormState, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const allAnnouncements = (announcements || []) as Announcement[];
  const list = allAnnouncements.filter((a) => matchesQuery(search, a.title, a.body));

  const columns = useTableColumns<Announcement>(
    "admin-announcements",
    [
      { key: "title", label: t("announcements.field_title"), hideable: false },
      { key: "target", label: t("announcements.target") },
      { key: "published", label: t("announcements.published"), isEmpty: (a) => !a.published_at },
      { key: "expires", label: t("announcements.expires"), isEmpty: (a) => !a.expires_at },
      { key: "dismissals", label: t("announcements.dismissals") },
      { key: "actions", label: "", hideable: false },
    ],
    list
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  /** The row's actions, shared by the table row and the phone card. */
  const announcementActions = (a: Announcement): RowAction[] => [
    {
      key: "edit",
      label: t("common:buttons.edit"),
      icon: Pencil,
      onSelect: () => handleOpenEdit(a),
      primary: true,
    },
    {
      key: "delete",
      label: t("common.delete"),
      icon: Trash2,
      onSelect: () => setDeleteConfirmId(String(a.id)),
      danger: true,
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("announcements.title")}
        subtitle={t("announcements.description")}
        actions={
        <div className="flex flex-col gap-2 max-sm:w-full sm:flex-row sm:items-center">
          <ListSearch
            name="announcement-search"
            value={search}
            onChange={setSearch}
            placeholder={t("announcements.searchPlaceholder")}
          />
          <ColumnPicker columns={columns} />
        </div>
        }
        secondaryActions={[
          {
            key: "export",
            label: t("announcements.exportCsv"),
            icon: Download,
            disabled: list.length === 0,
            onSelect: () =>
              exportToCsv(
                list,
                [
                  { header: t("announcements.field_title"), accessor: (r) => String(r.title ?? "") },
                  { header: t("announcements.target"), accessor: (r) => labels.announcementTarget(r.target_type) },
                  {
                    header: t("announcements.published"),
                    accessor: (r) => (r.published_at ? String(r.published_at).slice(0, 10) : ""),
                  },
                  {
                    header: t("announcements.expires"),
                    accessor: (r) => (r.expires_at ? String(r.expires_at).slice(0, 10) : ""),
                  },
                  { header: t("announcements.dismissals"), accessor: (r) => Number(r.dismissal_count ?? 0) },
                ],
                "announcements"
              ),
          },
        ]}
        primaryAction={{ label: t("announcements.create"), icon: Plus, onClick: handleOpenCreate, ...superOnly.button }}
      />

      <Card>
        <CardContent className="p-0">
          <MobileCardList isEmpty={list.length === 0} emptyLabel={t("announcements.empty")}>
            {list.map((a) => (
              <MobileCard
                key={String(a.id)}
                title={String(a.title || "-")}
                badges={
                  <Badge variant={a.target_type === "all" ? "default" : "info"}>
                    {labels.announcementTarget(a.target_type)}
                  </Badge>
                }
                fields={[
                  {
                    label: t("announcements.published"),
                    value: a.published_at
                      ? formatDate(String(a.published_at))
                      : "-",
                  },
                  {
                    label: t("announcements.expires"),
                    value: a.expires_at ? formatDate(String(a.expires_at)) : "-",
                  },
                  {
                    label: t("announcements.dismissals"),
                    value: String(a.dismissal_count ?? 0),
                  },
                ]}
                onActivate={() => handleOpenEdit(a)}
                actions={<RowActions actions={announcementActions(a)} />}
              />
            ))}
          </MobileCardList>
          <div className="hidden md:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("announcements.field_title")}</TableHead>
                  {columns.show("target") && <TableHead>{t("announcements.target")}</TableHead>}
                  {columns.show("published") && <TableHead>{t("announcements.published")}</TableHead>}
                  {columns.show("expires") && <TableHead>{t("announcements.expires")}</TableHead>}
                  {columns.show("dismissals") && <TableHead>{t("announcements.dismissals")}</TableHead>}
                  <TableHead className="w-px text-end">{t("announcements.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((a) => (
                  <TableRow key={String(a.id)} onActivate={() => handleOpenEdit(a)}>
                    <TableCell className="font-medium text-gray-900 dark:text-gray-100">
                      {String(a.title || "-")}
                    </TableCell>
                    {columns.show("target") && (
                      <TableCell>
                        <Badge variant={a.target_type === "all" ? "default" : "info"}>
                          {labels.announcementTarget(a.target_type)}
                        </Badge>
                        {a.target_id ? (
                          <span className="ms-1 text-xs text-gray-400">
                            ({String(a.target_id).slice(0, 8)}...)
                          </span>
                        ) : null}
                      </TableCell>
                    )}
                    {columns.show("published") && (
                      <TableCell className="text-gray-600 dark:text-gray-400">
                        {a.published_at
                          ? formatDate(String(a.published_at))
                          : "-"}
                      </TableCell>
                    )}
                    {columns.show("expires") && (
                      <TableCell className="text-gray-600 dark:text-gray-400">
                        {a.expires_at
                          ? formatDate(String(a.expires_at))
                          : "-"}
                      </TableCell>
                    )}
                    {columns.show("dismissals") && (
                      <TableCell className="text-gray-600 dark:text-gray-400">
                        <Badge variant="default">{String(a.dismissal_count ?? 0)}</Badge>
                      </TableCell>
                    )}
                    <TableCell>
                      <RowActions actions={announcementActions(a)} />
                    </TableCell>
                  </TableRow>
                ))}
                {list.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.visibleCount} className="text-center text-gray-500 dark:text-gray-400 py-8">
                      {t("announcements.empty")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Create/Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={handleClose}
        title={editingAnnouncement ? t("announcements.edit") : t("announcements.create")}
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            name="announcement-title"
            label={t("announcements.field_title")}
            value={formData.title}
            onChange={(e) => updateField("title", e.target.value)}
            required
            placeholder={t("announcements.title_placeholder")}
          />

          {/* One editor, the same as documents' notes: the banner shows the
              formatted version, the plain text is kept for search and as a
              fallback. It used to be a plain field plus a second one where
              HTML had to be typed by hand, and the banner showed only the
              plain one. */}
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t("announcements.body")}
            </span>
            <RichTextEditor
              key={editingAnnouncement ? String(editingAnnouncement.id) : "new"}
              content={formData.body_html || formData.body}
              onChange={(html, text) =>
                setFormData((prev) => ({ ...prev, body_html: html, body: text }))
              }
              minHeight="120px"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              name="announcement-target-type"
              label={t("announcements.target_type")}
              value={formData.target_type}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, target_type: e.target.value, target_id: "" }))
              }
              options={[
                { value: "all", label: t("announcements.target_all") },
                { value: "plan", label: t("announcements.target_plan") },
                { value: "tenant", label: t("announcements.target_tenant") },
                { value: "trial", label: t("announcements.target_trial") },
              ]}
            />
            {formData.target_type === "tenant" ? (
              <Select
                name="announcement-target-tenant"
                label={t("announcements.target_tenant")}
                value={formData.target_id}
                onChange={(e) => updateField("target_id", e.target.value)}
                required
                options={[
                  { value: "", label: t("announcements.select_target") },
                  ...tenants.map((tn) => ({ value: tn.id, label: String(tn.name || tn.id) })),
                ]}
              />
            ) : formData.target_type === "plan" ? (
              <Select
                name="announcement-target-plan"
                label={t("announcements.target_plan")}
                value={formData.target_id}
                onChange={(e) => updateField("target_id", e.target.value)}
                required
                options={[
                  { value: "", label: t("announcements.select_target") },
                  ...plans.map((pl) => ({ value: pl.id, label: String(pl.name || pl.slug || pl.id) })),
                ]}
              />
            ) : (
              <div />
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              name="announcement-published-at"
              label={t("announcements.published_at")}
              type="datetime-local"
              value={formData.published_at}
              onChange={(e) => updateField("published_at", e.target.value)}
            />
            <Input
              name="announcement-expires-at"
              label={t("announcements.expires_at")}
              type="datetime-local"
              value={formData.expires_at}
              onChange={(e) => updateField("expires_at", e.target.value)}
            />
          </div>
          <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("announcements.published_now")}</p>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button variant="secondary" type="button" onClick={handleClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              isLoading={createAnnouncement.isPending || updateAnnouncement.isPending}
            >
              {editingAnnouncement ? t("common.update") : t("common.create")}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!deleteConfirmId}
        onClose={() => setDeleteConfirmId(null)}
        title={t("announcements.delete_confirm_title")}
        size="sm"
      >
        <p className="text-gray-600 dark:text-gray-400 mb-6 wrap-anywhere">
          {t("announcements.delete_confirm_message")}
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setDeleteConfirmId(null)}>
            {t("common.cancel")}
          </Button>
          <Button
            {...superOnly.button}
            variant="danger"
            onClick={() => deleteConfirmId && handleDelete(deleteConfirmId)}
            isLoading={deleteAnnouncement.isPending}
          >
            {t("common.delete")}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
