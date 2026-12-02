import { useEffect } from "react";
import { useQueryClient, type Query } from "@tanstack/react-query";

const isAdminQuery = (query: Query) =>
  typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("admin-");

const isAnalyticsQuery = (query: Query) =>
  typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("admin-analytics");

/**
 * After any admin write, the figures elsewhere in the panel are out of date.
 *
 * Each mutation invalidated only its own list, so the dashboard kept its cached
 * figures (fresh for a minute, and persisted across reloads): an admin who
 * priced a subscription and went back to the dashboard saw the old MRR for
 * several seconds before the numbers moved. The dashboard figures are dropped
 * outright, so it waits for the new ones instead of showing the old ones
 * first; every other admin list is refetched.
 */
export function useAdminMutationSync() {
  const queryClient = useQueryClient();

  useEffect(() => {
    return queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      queryClient.removeQueries({ predicate: isAnalyticsQuery });
      queryClient.invalidateQueries({ predicate: (q) => isAdminQuery(q) && !isAnalyticsQuery(q) });
    });
  }, [queryClient]);
}
