import { isTenantSituation, type TenantSituation } from "@/lib/tenant-situation";

/**
 * Where a business stands, computed server-side (src/lib/tenant-situation.ts).
 * It replaces the stored status, whose "Active" only meant "activated once".
 */
export const SITUATION_VARIANT: Record<TenantSituation, "success" | "warning" | "danger" | "default" | "info"> = {
  paying: "success",
  unpaid: "warning",
  comp: "info",
  trial: "info",
  trial_ended: "default",
  churned: "warning",
  suspended: "danger",
};

export function situationOfRow(tenant: Record<string, unknown>): TenantSituation {
  return isTenantSituation(tenant.situation) ? tenant.situation : "trial_ended";
}
