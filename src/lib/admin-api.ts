import { adminApiCall } from "./admin-api-adapter";
import type { CursorPage } from "@/types";
import type { TablePreferences, TablePreferenceUpdate } from "./table-preferences";

/** Generic admin row shape (the admin dashboard is untyped by design). */
type AdminRow = Record<string, unknown>;

// Admin Auth commands
export const adminAuthApi = {
  login: (input: { username: string; password: string }) =>
    adminApiCall<{ id: string; username: string; display_name: string; email: string; role: string }>("admin_login", { input }),
  logout: () => adminApiCall<void>("admin_logout"),
  getMe: () =>
    adminApiCall<{ id: string; username: string; display_name: string; email: string; role: string; totp_enabled?: boolean } | null>("admin_get_me"),
  totpSetup: () =>
    adminApiCall<{ secret: string; uri: string }>("admin_totp_setup"),
  totpVerifySetup: (code: string) =>
    adminApiCall<{ success: boolean; backup_codes: string[] }>("admin_totp_verify_setup", { input: { code } }),
  totpDisable: (password: string) =>
    adminApiCall<{ success: boolean }>("admin_totp_disable", { input: { password } }),
  getTablePreferences: () => adminApiCall<TablePreferences>("admin_get_table_preferences"),
  updateTablePreference: (input: TablePreferenceUpdate) =>
    adminApiCall<TablePreferences>("admin_update_table_preference", { input }),
};

// Plans commands
export const adminPlansApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_plans"),
  getById: (id: string) => adminApiCall<unknown>("get_admin_plan", { id }),
  create: (input: Record<string, unknown>) => adminApiCall<unknown>("create_admin_plan", { input }),
  update: (input: Record<string, unknown>) => adminApiCall<unknown>("update_admin_plan", { input }),
  delete: (id: string) => adminApiCall<void>("delete_admin_plan", { id }),
};

// Tenants commands
export const adminTenantsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_tenants"),
  getPage: (p: {
    limit: number;
    cursor?: string;
    status?: string;
    search?: string;
    trial?: string;
    situation?: string;
  }) => adminApiCall<CursorPage<AdminRow>>("get_admin_tenants", p),
  getById: (id: string) => adminApiCall<unknown>("get_admin_tenant", { id }),
  update: (input: Record<string, unknown>) => adminApiCall<unknown>("update_admin_tenant", { input }),
  delete: (id: string) => adminApiCall<void>("delete_admin_tenant", { id }),
  suspend: (id: string) => adminApiCall<unknown>("suspend_admin_tenant", { id }),
  activate: (id: string) => adminApiCall<unknown>("activate_admin_tenant", { id }),
  grantTrial: (id: string, days: number) =>
    adminApiCall<unknown>("grant_tenant_trial", { id, input: { days } }),
  endTrial: (id: string) => adminApiCall<unknown>("end_tenant_trial", { id }),
  impersonate: (id: string) => adminApiCall<unknown>("impersonate_tenant", { id }),
  stopImpersonation: () => adminApiCall<void>("stop_impersonation"),
};

// Platform Admins commands
export const adminPlatformAdminsApi = {
  getAll: () => adminApiCall<unknown[]>("get_platform_admins"),
  create: (input: Record<string, unknown>) => adminApiCall<unknown>("create_platform_admin", { input }),
  update: (input: Record<string, unknown>) => adminApiCall<unknown>("update_platform_admin", { input }),
  delete: (id: string) => adminApiCall<void>("delete_platform_admin", { id }),
};

// Users commands
export const adminUsersApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_users"),
  getPage: (p: { limit: number; cursor?: string; search?: string }) =>
    adminApiCall<CursorPage<AdminRow>>("get_admin_users", p),
  disable: (id: string) => adminApiCall<unknown>("disable_admin_user", { id }),
  resetPassword: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("reset_admin_user_password", { id, input }),
};

// Subscriptions commands
export const adminSubscriptionsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_subscriptions"),
  getPage: (p: { limit: number; cursor?: string; status?: string }) =>
    adminApiCall<CursorPage<AdminRow>>("get_admin_subscriptions", p),
  getById: (id: string) => adminApiCall<unknown>("get_admin_subscription", { id }),
  create: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("create_admin_subscription", { input }),
  update: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("update_admin_subscription", { id, input }),
  renew: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("renew_admin_subscription", { id, input }),
  cancel: (id: string) => adminApiCall<unknown>("cancel_admin_subscription", { id }),
};

// Subscription Requests commands
export const adminSubscriptionRequestsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_subscription_requests"),
  getPage: (p: { limit: number; cursor?: string; status?: string; search?: string }) =>
    adminApiCall<CursorPage<AdminRow>>("get_admin_subscription_requests", p),
  approve: (id: string, input?: { coupon_decision?: "apply" | "drop" }) =>
    adminApiCall<unknown>("approve_subscription_request", { id, input }),
  reject: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("reject_subscription_request", { id, input }),
};

// Coupons commands
export const adminCouponsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_coupons"),
  create: (input: Record<string, unknown>) => adminApiCall<unknown>("create_admin_coupon", { input }),
  update: (input: Record<string, unknown>) => adminApiCall<unknown>("update_admin_coupon", { input }),
  delete: (id: string) => adminApiCall<void>("delete_admin_coupon", { id }),
};

// Features commands
export const adminFeaturesApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_features"),
  create: (input: Record<string, unknown>) => adminApiCall<unknown>("create_admin_feature", { input }),
  update: (input: Record<string, unknown>) => adminApiCall<unknown>("update_admin_feature", { input }),
  delete: (id: string) => adminApiCall<void>("delete_admin_feature", { id }),
  getTenantFeatures: (tenantId: string) => adminApiCall<unknown[]>("get_tenant_features", { tenantId }),
  updateTenantFeatures: (tenantId: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("update_tenant_features", { tenantId, input }),
};

// Analytics commands
export const adminAnalyticsApi = {
  getOverview: () => adminApiCall<unknown>("get_admin_analytics_overview"),
  getSignups: (startDate?: string, endDate?: string) =>
    adminApiCall<unknown[]>("get_admin_analytics_signups", { startDate, endDate }),
  getRevenue: (startDate?: string, endDate?: string) =>
    adminApiCall<unknown[]>("get_admin_analytics_revenue", { startDate, endDate }),
  getSubscriptions: () => adminApiCall<unknown>("get_admin_analytics_subscriptions"),
};

// Audit Logs commands
export const adminAuditLogsApi = {
  getAll: (params?: { page?: number; limit?: number; action?: string; adminId?: string; tenantId?: string; from?: string; to?: string }) =>
    adminApiCall<unknown>("get_admin_audit_logs", params as Record<string, unknown>),
};

// Announcements commands
export const adminAnnouncementsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_announcements"),
  create: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("create_admin_announcement", { input }),
  update: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("update_admin_announcement", { input }),
  delete: (id: string) => adminApiCall<void>("delete_admin_announcement", { id }),
};

// Subscription Invoices commands
export const adminSubscriptionInvoicesApi = {
  getAll: (filters?: { status?: string; tenantId?: string }) =>
    adminApiCall<unknown[]>("get_admin_subscription_invoices", filters as Record<string, unknown>),
  getPage: (p: { limit: number; cursor?: string; status?: string }) =>
    adminApiCall<CursorPage<AdminRow>>("get_admin_subscription_invoices", p),
  getById: (id: string) => adminApiCall<unknown>("get_admin_subscription_invoice", { id }),
  create: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("create_subscription_invoice", { input }),
  update: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("update_subscription_invoice", { id, input }),
  markPaid: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("mark_subscription_invoice_paid", { id, input }),
  remove: (id: string) => adminApiCall<unknown>("delete_subscription_invoice", { id }),
};

// Onboarding commands
export const adminOnboardingApi = {
  getAll: () => adminApiCall<unknown>("get_admin_onboarding"),
  getByTenant: (tenantId: string) =>
    adminApiCall<unknown>("get_admin_tenant_onboarding", { tenantId }),
};

// Data Requests commands
export const adminDataRequestsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_data_requests"),
  create: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("create_admin_data_request", { input }),
  update: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("update_admin_data_request", { id, input }),
  execute: (id: string, input: Record<string, unknown>) =>
    adminApiCall<unknown>("execute_admin_data_request", { id, input }),
  download: (id: string) => adminApiCall<unknown>("download_admin_data_request", { id }),
  /** Accounting records kept 10 years after a business was deleted. */
  legalArchives: () => adminApiCall<unknown[]>("get_admin_legal_archives"),
  /** Only an archive holding no accounting record can be erased early. */
  deleteLegalArchive: (id: string) => adminApiCall<void>("delete_admin_legal_archive", { id }),
};

// Referrals commands
export const adminReferralsApi = {
  getProgram: () => adminApiCall<unknown>("get_referral_program"),
  updateProgram: (input: Record<string, unknown>) => adminApiCall<unknown>("update_referral_program", { input }),
  getAll: () => adminApiCall<unknown[]>("get_admin_referrals"),
  getByTenant: (tenantId: string) =>
    adminApiCall<unknown[]>("get_admin_tenant_referrals", { tenantId }),
  toggle: (id: string, isActive: boolean) =>
    adminApiCall<unknown>("toggle_referral_code", { input: { id, is_active: isActive } }),
  create: (input: { tenant_id: string; code?: string }) =>
    adminApiCall<unknown>("create_admin_referral", { input }),
};

// System commands
export const adminSystemApi = {
  getHealth: () => adminApiCall<unknown>("get_admin_system_health"),
  getErrors: () => adminApiCall<unknown[]>("get_admin_system_errors"),
};

// Rate Limits commands
export const adminRateLimitsApi = {
  getAll: () => adminApiCall<unknown[]>("get_admin_rate_limits"),
  clear: (tenantId: string) =>
    adminApiCall<{ cleared: number }>("clear_admin_rate_limits", {
      input: { tenant_id: tenantId },
    }),
};

// Tenant-facing Subscription commands
export const tenantSubscriptionApi = {
  getCurrent: () => adminApiCall<unknown>("get_current_subscription"),
  request: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("request_subscription", { input }),
  getAvailablePlans: () => adminApiCall<unknown[]>("get_available_plans"),
  validateCoupon: (input: Record<string, unknown>) =>
    adminApiCall<unknown>("validate_coupon", { input }),
};

// Tenant-facing Announcements commands
export const tenantAnnouncementsApi = {
  getActive: () => adminApiCall<unknown[]>("get_active_announcements"),
  dismiss: (id: string) => adminApiCall<void>("dismiss_announcement", { id }),
};

// Probook's own seller identity on the invoices it issues.
export const adminBillingSettingsApi = {
  get: () => adminApiCall<Record<string, unknown>>("get_billing_settings"),
  update: (input: Record<string, unknown>) =>
    adminApiCall<Record<string, unknown>>("update_billing_settings", { input }),
  issueInvoice: (id: string, input?: { send_email?: boolean }) =>
    adminApiCall<unknown>("issue_subscription_invoice", { id, input }),
  sendInvoice: (id: string) => adminApiCall<unknown>("send_subscription_invoice", { id }),
};
