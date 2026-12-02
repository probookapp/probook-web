import { useQuery } from "@tanstack/react-query";
import { adminAnalyticsApi } from "@/lib/admin-api";

export function useAdminOverview() {
  return useQuery({
    queryKey: ["admin-analytics-overview"],
    queryFn: adminAnalyticsApi.getOverview,
    // Platform figures: always asked again when the dashboard opens.
    staleTime: 0,
  });
}

export function useAdminSignups(startDate?: string, endDate?: string) {
  return useQuery({
    queryKey: ["admin-analytics-signups", startDate, endDate],
    queryFn: () => adminAnalyticsApi.getSignups(startDate, endDate),
    // Platform figures: always asked again when the dashboard opens.
    staleTime: 0,
  });
}

export function useAdminRevenue(startDate?: string, endDate?: string) {
  return useQuery({
    queryKey: ["admin-analytics-revenue", startDate, endDate],
    queryFn: () => adminAnalyticsApi.getRevenue(startDate, endDate),
    // Platform figures: always asked again when the dashboard opens.
    staleTime: 0,
  });
}

export function useAdminSubscriptionStats() {
  return useQuery({
    queryKey: ["admin-analytics-subscriptions"],
    queryFn: adminAnalyticsApi.getSubscriptions,
    // Platform figures: always asked again when the dashboard opens.
    staleTime: 0,
  });
}

/**
 * Subscription mix by plan and status. The route existed and was wired into
 * admin-api.ts, but nothing rendered it.
 */
export function useAdminSubscriptionAnalytics() {
  return useQuery({
    queryKey: ["admin-analytics-subscriptions"],
    queryFn: () => adminAnalyticsApi.getSubscriptions(),
    // Platform figures: always asked again when the dashboard opens.
    staleTime: 0,
  });
}
