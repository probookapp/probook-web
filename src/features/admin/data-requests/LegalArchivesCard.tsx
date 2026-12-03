"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { adminDataRequestsApi } from "@/lib/admin-api";
import { formatDate } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, Button } from "@/components/ui";

type Archive = {
  id: string;
  tenant_name: string;
  tenant_slug: string;
  summary: Record<string, number> | null;
  retain_until: string;
  created_at: string;
};

/** The kinds worth naming in a row, in the order an accountant reads them. */
const SHOWN = ["invoices", "credit_notes", "payments", "pos_transactions", "pos_closures", "purchase_orders", "expenses"] as const;

/**
 * What is left of deleted businesses: the accounting records the law requires
 * keeping 10 years (lib/tenant-data.ts). Each download is audited.
 */
export function LegalArchivesCard() {
  const { t } = useTranslation("admin");
  const { data } = useQuery({
    queryKey: ["admin-legal-archives"],
    queryFn: () => adminDataRequestsApi.legalArchives() as Promise<Archive[]>,
  });
  const archives = data ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("data_requests.archives.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-gray-500 dark:text-gray-400">{t("data_requests.archives.help")}</p>
        {archives.length === 0 ? (
          <p className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">{t("data_requests.archives.empty")}</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {archives.map((a) => {
              const summary = a.summary ?? {};
              const parts = SHOWN.filter((k) => summary[k]).map((k) =>
                t(`data_requests.archives.kinds.${k}`, { count: summary[k] })
              );
              return (
                <li key={a.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 dark:text-gray-100">{a.tenant_name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {t("data_requests.archives.dates", {
                        deleted: formatDate(a.created_at),
                        until: formatDate(a.retain_until),
                      })}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {parts.length > 0 ? parts.join(" · ") : t("data_requests.archives.nothing")}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => window.open(`/api/admin/legal-archives/${a.id}/download`, "_blank")}
                  >
                    <Download className="h-4 w-4" />
                    {t("data_requests.download")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
