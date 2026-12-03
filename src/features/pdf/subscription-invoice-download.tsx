"use client";

import type { IssuedInvoiceData } from "@/lib/platform-invoices-types";

/**
 * The API answers in snake_case, nested objects included, so the snapshot
 * arrives as `legal_number`, `seller.company_name`… The PDF reads it in
 * the shape it was written in.
 */
function camelize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
        camelize(v),
      ])
    );
  }
  return value;
}

/**
 * Save an issued Probook invoice as a PDF. The renderer is imported on the
 * click, so the pages listing invoices do not carry @react-pdf in their chunk.
 */
export async function downloadSubscriptionInvoice(raw: unknown): Promise<void> {
  const data = camelize(raw) as IssuedInvoiceData;
  const [{ pdf }, { SubscriptionInvoicePDF }] = await Promise.all([
    import("@react-pdf/renderer"),
    import("./SubscriptionInvoicePDF"),
  ]);
  const blob = await pdf(<SubscriptionInvoicePDF data={data} />).toBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${data.kind === "credit_note" ? "Avoir" : "Facture"}-${data.legalNumber}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
