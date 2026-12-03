"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, PageHeader, Textarea } from "@/components/ui";
import { adminBillingSettingsApi } from "@/lib/admin-api";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";

type Settings = Record<string, unknown>;

const TEXT_FIELDS = [
  ["identity", ["company_name", "legal_form", "capital", "address", "city", "postal_code", "country", "phone", "email"]],
  ["tax", ["nif", "rc", "nis", "art"]],
  ["bank", ["bank_name", "rib"]],
] as const;

const REQUIRED = new Set(["company_name", "address", "nif", "rc", "nis"]);

/**
 * Probook's identity as the seller, printed on every invoice it issues to its
 * customers. Until the required fields are filled, paid invoices are recorded
 * but not issued (no legal number, nothing sent).
 */
export function BillingSettingsPage() {
  const { t } = useTranslation("admin");
  const superOnly = useSuperAdminOnly();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-billing-settings"], queryFn: adminBillingSettingsApi.get });
  // What the admin typed, laid over what is saved: no copy of the server
  // state to keep in sync.
  const [edits, setEdits] = useState<Settings>({});
  const form: Settings = { ...(data ?? {}), ...edits };
  const save = useMutation({
    mutationFn: (input: Settings) => adminBillingSettingsApi.update(input),
    onSuccess: (fresh) => {
      queryClient.setQueryData(["admin-billing-settings"], fresh);
      setEdits({});
    },
  });

  const missing = (data?.missing as string[] | undefined) ?? [];
  const str = (k: string) => (form[k] == null ? "" : String(form[k]));
  const set = (k: string, v: unknown) => setEdits((p) => ({ ...p, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: Settings = {};
    for (const [, keys] of TEXT_FIELDS) for (const k of keys) input[k] = str(k);
    input.vat_rate = Number(form.vat_rate ?? 19);
    input.prices_include_vat = Boolean(form.prices_include_vat);
    input.vat_exempt = Boolean(form.vat_exempt);
    input.vat_exemption_mention = str("vat_exemption_mention");
    input.stamp_duty_on_cash = Boolean(form.stamp_duty_on_cash);
    input.email_invoices = Boolean(form.email_invoices);
    input.invoice_prefix = str("invoice_prefix") || "PB";
    input.footer_note = str("footer_note");
    try {
      await save.mutateAsync(input);
    } catch {
      // The admin error toast already says why.
    }
  };

  const check = (k: string, label: string, help?: string) => (
    <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
      <input
        type="checkbox"
        name={`billing-${k}`}
        checked={Boolean(form[k])}
        onChange={(e) => set(k, e.target.checked)}
        className="mt-0.5 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
      />
      <span>
        {label}
        {help && <span className="block text-xs text-gray-500 dark:text-gray-400">{help}</span>}
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      <PageHeader title={t("billingSettings.title")} subtitle={t("billingSettings.subtitle")} />

      {missing.length > 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {t("billingSettings.incomplete", {
              fields: missing.map((k) => t(`billingSettings.fields.${k}`)).join(", "),
            })}
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{t("billingSettings.complete")}</span>
        </div>
      )}

      {TEXT_FIELDS.map(([section, keys]) => (
        <Card key={section}>
          <CardHeader>
            <CardTitle>{t(`billingSettings.sections.${section}`)}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {keys.map((k) => (
              <Input
                key={k}
                name={`billing-${k}`}
                label={`${t(`billingSettings.fields.${k}`)}${REQUIRED.has(k) ? " *" : ""}`}
                value={str(k)}
                onChange={(e) => set(k, e.target.value)}
              />
            ))}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>{t("billingSettings.sections.invoices")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              name="billing-vat_rate"
              type="number"
              min="0"
              max="100"
              step="0.01"
              label={t("billingSettings.fields.vat_rate")}
              value={str("vat_rate")}
              onChange={(e) => set("vat_rate", e.target.value)}
              disabled={Boolean(form.vat_exempt)}
            />
            <div>
              <Input
                name="billing-invoice_prefix"
                label={t("billingSettings.fields.invoice_prefix")}
                value={str("invoice_prefix")}
                onChange={(e) => set("invoice_prefix", e.target.value.toUpperCase())}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t("billingSettings.prefixHint", {
                  example: `${str("invoice_prefix") || "PB"}-${new Date().getFullYear()}-0001`,
                })}
              </p>
            </div>
          </div>
          {check("prices_include_vat", t("billingSettings.fields.prices_include_vat"), t("billingSettings.pricesIncludeVatHelp"))}
          {check("vat_exempt", t("billingSettings.fields.vat_exempt"))}
          {Boolean(form.vat_exempt) && (
            <Input
              name="billing-vat_exemption_mention"
              label={t("billingSettings.fields.vat_exemption_mention")}
              value={str("vat_exemption_mention")}
              onChange={(e) => set("vat_exemption_mention", e.target.value)}
            />
          )}
          {check("stamp_duty_on_cash", t("billingSettings.fields.stamp_duty_on_cash"), t("billingSettings.stampHelp"))}
          {check("email_invoices", t("billingSettings.fields.email_invoices"), t("billingSettings.emailHelp"))}
          <Textarea
            name="billing-footer_note"
            label={t("billingSettings.fields.footer_note")}
            value={str("footer_note")}
            onChange={(e) => set("footer_note", e.target.value)}
            rows={2}
          />
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" isLoading={save.isPending} {...superOnly.button}>
          {t("billingSettings.save")}
        </Button>
      </div>
    </form>
  );
}
