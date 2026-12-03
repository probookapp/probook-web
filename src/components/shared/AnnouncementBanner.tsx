"use client";

import { X } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import dynamic from "next/dynamic";
import { tenantAnnouncementsApi } from "@/lib/admin-api";

// The sanitising renderer lives with the editor (DOMPurify needs a document):
// loaded only when an announcement carries formatting, never in the layout chunk.
const RichTextDisplay = dynamic(
  () => import("@/components/ui/RichTextEditor").then((m) => m.RichTextDisplay),
  { ssr: false }
);

type Announcement = Record<string, unknown>;

export function AnnouncementBanner() {
  const { t } = useTranslation("admin");
  const queryClient = useQueryClient();

  const { data: announcements } = useQuery({
    queryKey: ["active-announcements"],
    queryFn: tenantAnnouncementsApi.getActive,
    retry: false,
    refetchOnWindowFocus: false,
    // Fetched afresh on every page: the app's 60 s cache (persisted across
    // reloads) kept a just-published announcement out of sight for a minute.
    staleTime: 0,
  });

  const dismissMutation = useMutation({
    mutationFn: (id: string) => tenantAnnouncementsApi.dismiss(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["active-announcements"] });
    },
  });

  const list = (announcements || []) as Announcement[];

  if (list.length === 0) return null;

  return (
    <div className="space-y-2">
      {list.map((announcement) => (
        <div
          key={String(announcement.id)}
          className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg px-4 py-3 flex items-start gap-3"
        >
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
              {String(announcement.title || "")}
            </p>
            {/* The formatted version the admin wrote, sanitised; the plain text
                only for announcements made before the editor. */}
            {announcement.body_html ? (
              <RichTextDisplay
                content={String(announcement.body_html)}
                className="mt-1 text-sm text-blue-700 dark:text-blue-300 prose-p:my-0 prose-p:text-inherit prose-strong:text-inherit prose-li:text-inherit prose-headings:text-inherit"
              />
            ) : announcement.body ? (
              <p className="text-sm text-blue-700 dark:text-blue-300 mt-1">
                {String(announcement.body)}
              </p>
            ) : null}
          </div>
          <button
            onClick={() => dismissMutation.mutate(String(announcement.id))}
            className="shrink-0 -m-1.5 p-2.5 lg:m-0 lg:p-1 text-blue-400 hover:text-blue-600 dark:hover:text-blue-200 transition-colors"
            aria-label={t("common:aria.closeNotification")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
