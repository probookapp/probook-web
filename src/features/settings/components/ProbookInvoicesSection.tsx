"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileDown } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { downloadSubscriptionInvoice } from "@/features/pdf/subscription-invoice-download";

type IssuedInvoice = {
  id: string;
  legal_number: string;
  issued_at: string;
  status: string;
  kind?: "invoice" | "credit_note";
  issued_data: { total_to_pay?: number; currency?: string } & Record<string, unknown>;
};

/**
 * The invoices Probook issued to this business for its subscription, to
 * download as PDF. The e-mail sent at each issue links here.
 */
export function ProbookInvoicesSection() {
  const { t, i18n } = useTranslation("settings");
  const { data } = useQuery({
    queryKey: ["probook-invoices"],
    queryFn: async () => {
      const res = await fetch("/api/subscription/invoices", { credentials: "include" });
      if (!res.ok) return [] as IssuedInvoice[];
      return (await res.json()) as IssuedInvoice[];
    },
  });
  const invoices = data ?? [];
  const money = (minor: number, currency: string) =>
    new Intl.NumberFormat(i18n.language === "ar" ? "ar-DZ" : i18n.language, {
      style: "currency",
      currency,
    }).format(minor / 100);

  return (
    <Card id="probook-invoices">
      <CardHeader>
        <CardTitle>{t("probookInvoices.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {invoices.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t("probookInvoices.empty")}</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {invoices.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {inv.kind === "credit_note" ? `${t("probookInvoices.creditNote")} ` : ""}
                    {inv.legal_number}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {formatDate(inv.issued_at)}
                    {inv.issued_data.total_to_pay != null && inv.issued_data.currency
                      ? ` · ${money(Number(inv.issued_data.total_to_pay), String(inv.issued_data.currency))}`
                      : ""}
                    {inv.status === "refunded" ? ` · ${t("probookInvoices.refunded")}` : ""}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => downloadSubscriptionInvoice(inv.issued_data)}>
                  <FileDown className="h-4 w-4" />
                  {t("probookInvoices.download")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
