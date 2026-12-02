"use client";

import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/utils";
import { Search, Power, KeyRound, Download } from "lucide-react";
import { exportToCsv } from "@/lib/csv-export";
import {
  Button,
  Card,
  CardContent,
  Modal,
  Input,
  Badge,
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
  useAdminUsersInfinite,
  useDisableUser,
  useResetUserPassword,
} from "./hooks/useAdminUsers";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";
import { useAdminLabels } from "@/features/admin/hooks/useAdminLabels";
import { MobileCard, MobileCardList } from "@/features/admin/components/MobileCard";

type User = Record<string, unknown>;

export function AdminUsersPage() {
  const { t } = useTranslation("admin");
  const labels = useAdminLabels();
  const superOnly = useSuperAdminOnly();
  const [search, setSearch] = useState("");
  const [resetPasswordUser, setResetPasswordUser] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState("");

  // Debounce the search box before hitting the server-side `search` filter.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Search is forwarded to the route's server-side `search` filter.
  const {
    data: userPages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useAdminUsersInfinite(debouncedSearch || undefined);
  const users = useMemo(
    () => userPages?.pages.flatMap((page) => page.data),
    [userPages]
  );
  const disableUser = useDisableUser();
  const resetPassword = useResetUserPassword();

  const handleToggleActive = async (user: User) => {
    try {
      await disableUser.mutateAsync(String(user.id));
    } catch {
      // The admin error toast already says why; nothing else to undo.
    }
  };

  const handleOpenResetPassword = (user: User) => {
    setResetPasswordUser(user);
    setNewPassword("");
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordUser) return;
    try {
      await resetPassword.mutateAsync({
        id: String(resetPasswordUser.id),
        input: { new_password: newPassword },
      });
    } catch {
      // The admin error toast already says why; the dialog stays open.
      return;
    }
    setResetPasswordUser(null);
    setNewPassword("");
  };

  const columns = useTableColumns(
    "admin-users",
    [
      { key: "username", label: t("users.username"), hideable: false },
      { key: "displayName", label: t("users.display_name"), isEmpty: (u: User) => !u.display_name },
      { key: "tenant", label: t("users.tenant") },
      { key: "role", label: t("users.role") },
      { key: "active", label: t("users.active") },
      { key: "created", label: t("users.created") },
      { key: "actions", label: "", hideable: false },
    ],
    users as User[] | undefined
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  // Filtering happens server-side (`search` query param) — render as-is.
  const filteredUsers = (users || []) as User[];

  /** The row's actions, shared by the table row and the phone card. */
  const userActions = (user: User): RowAction[] => [
    {
      key: "resetPassword",
      label: t("users.reset_password"),
      icon: KeyRound,
      onSelect: () => handleOpenResetPassword(user),
      disabled: !superOnly.allowed,
      disabledReason: superOnly.icon.title,
    },
    {
      key: "toggleActive",
      label: user.is_active ? t("users.disable") : t("users.enable"),
      icon: Power,
      onSelect: () => handleToggleActive(user),
      danger: !!user.is_active,
      disabled: !superOnly.allowed || disableUser.isPending,
      disabledReason: superOnly.icon.title,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("users.title")}
        subtitle={t("users.description")}
        secondaryActions={[
          {
            key: "export",
            label: t("users.exportCsv"),
            icon: Download,
            disabled: filteredUsers.length === 0,
            onSelect: () =>
              exportToCsv(
                filteredUsers,
                [
                  { header: t("users.username"), accessor: (r) => String(r.username ?? "") },
                  { header: t("users.display_name"), accessor: (r) => String(r.display_name ?? "") },
                  { header: t("users.email"), accessor: (r) => String(r.email ?? "") },
                  { header: t("users.role"), accessor: (r) => (r.role ? labels.userRole(r.role) : "") },
                  { header: t("users.tenant"), accessor: (r) => String((r.tenant as Record<string, unknown>)?.name ?? r.tenant_name ?? "") },
                  { header: t("users.status"), accessor: (r) => (r.is_active ? t("users.active") : t("users.inactive")) },
                ],
                "users"
              ),
          },
        ]}
      />

      <Card>
        <CardContent className="p-0">
          <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-2">
              <div className="relative w-full max-w-sm">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  name="user-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("users.search_placeholder")}
                  autoComplete="off"
                  className="ps-9"
                />
              </div>
              <ColumnPicker columns={columns} />
            </div>
          </div>
          {/* Mobile card view */}
          <MobileCardList isEmpty={filteredUsers.length === 0} emptyLabel={t("users.empty")}>
            {filteredUsers.map((user) => {
              const tenant = user.tenant as Record<string, unknown> | undefined;
              return (
                <MobileCard
                  key={String(user.id)}
                  title={String(user.username || "-")}
                  subtitle={user.display_name ? String(user.display_name) : undefined}
                  badges={
                    <>
                      <Badge variant={user.role === "admin" ? "info" : "default"}>
                        {labels.userRole(user.role)}
                      </Badge>
                      {/* No column header on a card to say what "Yes" answers. */}
                      <Badge variant={user.is_active ? "success" : "danger"}>
                        {user.is_active ? t("users.active") : t("users.inactive")}
                      </Badge>
                    </>
                  }
                  fields={[
                    { label: t("users.tenant"), value: tenant ? String(tenant.name || "-") : "-" },
                  ]}
                  actions={<RowActions actions={userActions(user)} />}
                />
              );
            })}
          </MobileCardList>
          <div className="hidden md:block overflow-x-auto">
            <Table className="min-w-225">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("users.username")}</TableHead>
                  {columns.show("displayName") && <TableHead>{t("users.display_name")}</TableHead>}
                  {columns.show("tenant") && <TableHead>{t("users.tenant")}</TableHead>}
                  {columns.show("role") && <TableHead>{t("users.role")}</TableHead>}
                  {columns.show("active") && <TableHead>{t("users.active")}</TableHead>}
                  {columns.show("created") && <TableHead>{t("users.created")}</TableHead>}
                  <TableHead className="w-px text-end">{t("users.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user) => {
                  const tenant = user.tenant as Record<string, unknown> | undefined;
                  return (
                    <TableRow key={String(user.id)}>
                      <TableCell className="font-medium text-gray-900 dark:text-gray-100">
                        {String(user.username || "-")}
                      </TableCell>
                      {columns.show("displayName") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {String(user.display_name || "-")}
                        </TableCell>
                      )}
                      {columns.show("tenant") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {tenant ? String(tenant.name || "-") : "-"}
                        </TableCell>
                      )}
                      {columns.show("role") && (
                        <TableCell>
                          <Badge variant={user.role === "admin" ? "info" : "default"}>
                            {labels.userRole(user.role)}
                          </Badge>
                        </TableCell>
                      )}
                      {columns.show("active") && (
                        <TableCell>
                          <Badge variant={user.is_active ? "success" : "danger"}>
                            {user.is_active ? t("common.yes") : t("common.no")}
                          </Badge>
                        </TableCell>
                      )}
                      {columns.show("created") && (
                        <TableCell className="text-gray-600 dark:text-gray-400">
                          {user.created_at
                            ? formatDate(String(user.created_at))
                            : "-"}
                        </TableCell>
                      )}
                      <TableCell>
                        <RowActions actions={userActions(user)} />
                      </TableCell>
                    </TableRow>
                  );
                })}
                {filteredUsers.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.visibleCount} className="text-center text-gray-500 dark:text-gray-400 py-8">
                      {t("users.empty")}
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
            loadedCount={filteredUsers.length}
          />
        </CardContent>
      </Card>

      {/* Reset Password Modal */}
      <Modal
        isOpen={!!resetPasswordUser}
        onClose={() => setResetPasswordUser(null)}
        title={t("users.reset_password_title")}
        size="sm"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("users.reset_password_for", {
              username: resetPasswordUser
                ? String(resetPasswordUser.username)
                : "",
            })}
          </p>
          <Input
            name="new-password"
            label={t("users.new_password")}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            minLength={8}
            placeholder={t("users.new_password_placeholder")}
          />
          <div className="flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
            <Button
              variant="secondary"
              type="button"
              onClick={() => setResetPasswordUser(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
  {...superOnly.button} type="submit" isLoading={resetPassword.isPending}>
              {t("users.reset_password")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
