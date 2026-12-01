"use client";

import { useTranslation } from "react-i18next";
import { useLocale } from "@/lib/navigation";
import { translatedName, type Translations } from "@/lib/translated-name";

/**
 * Labels for the values the platform admin screens print: statuses, billing
 * cycles, roles, audit actions, plan names.
 *
 * The API returns these as raw enum strings ("active", "yearly",
 * "tenant.grant_trial"), and every screen used to print them as is, so a French
 * admin read English codes. One place maps them, so a status reads the same on
 * the tenants list, the tenant page and the subscriptions list.
 *
 * An unknown value falls back to itself rather than to a key path: a new status
 * or audit action shows up readable before anyone translates it, and checking
 * `exists` first keeps it out of the missing-key log.
 */
export function useAdminLabels() {
  const { t, i18n } = useTranslation("admin");
  const locale = useLocale();

  const lookup = (key: string, raw: string): string =>
    i18n.exists(key, { ns: "admin" }) ? t(key) : raw;

  const lookupIn = (key: string, raw: string): string =>
    i18n.exists(key) ? t(key) : raw;

  const enumLabel = (group: "status" | "billingCycle" | "requestType", value: unknown): string => {
    const raw = value == null ? "" : String(value);
    if (!raw) return "-";
    return lookup(`enums.${group}.${raw}`, raw);
  };

  return {
    /** Tenant, subscription, request, invoice and data-request statuses. */
    status: (value: unknown) => enumLabel("status", value),
    billingCycle: (value: unknown) => enumLabel("billingCycle", value),
    /** Subscription request type: new, upgrade, downgrade, renewal. */
    requestType: (value: unknown) => enumLabel("requestType", value),
    /** Data request type: export, deletion. */
    dataRequestType: (value: unknown) => {
      const raw = value == null ? "" : String(value);
      return raw ? lookup(`data_requests.type_${raw}`, raw) : "-";
    },
    /** A tenant user's role: the same words the app's own navigation uses. */
    userRole: (value: unknown) => {
      const raw = value == null ? "" : String(value);
      return raw ? lookupIn(`navigation:${raw}`, raw) : "-";
    },
    /** A platform admin's role. */
    adminRole: (value: unknown) => {
      if (value === "super_admin") return t("platformAdmins.superAdmin");
      if (value === "support_agent") return t("platformAdmins.supportAgent");
      return value == null || value === "" ? "-" : String(value);
    },
    paymentMethod: (value: unknown) => {
      const raw = value == null ? "" : String(value);
      return raw ? lookup(`subscriptionInvoices.method.${raw}`, raw) : "-";
    },
    couponType: (value: unknown) => {
      if (value === "percentage") return t("coupons.percentage");
      if (value === "fixed") return t("coupons.fixed");
      return value == null || value === "" ? "-" : String(value);
    },
    announcementTarget: (value: unknown) => {
      const raw = value == null || value === "" ? "all" : String(value);
      return lookup(`announcements.target_${raw}`, raw);
    },
    /** "tenant.grant_trial" → "Essai gratuit accordé"; unknown actions stay raw. */
    auditAction: (value: unknown) => {
      const raw = value == null ? "" : String(value);
      return raw ? lookup(`auditActions.${raw.replace(/\./g, "_")}`, raw) : "-";
    },
    /** A plan's or a feature's name or description in the reader's language, English as fallback. */
    localized: (base: unknown, translations: unknown) =>
      translatedName(base == null ? null : String(base), translations as Translations, locale),
    /** A plan row as the API returns it (`name` + `name_translations`), or "-". */
    planName: (plan: unknown) => {
      const row = plan as { name?: unknown; name_translations?: unknown } | null | undefined;
      if (!row?.name) return "-";
      return translatedName(String(row.name), row.name_translations as Translations, locale);
    },
    locale,
  };
}
