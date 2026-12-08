import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { reportRange } from "@/lib/report-range";
import { loadSales } from "@/lib/report-sales";

/**
 * Revenue per client over the period — the same sales as every other sales
 * report (src/lib/report-sales.ts). Till tickets without a client are grouped
 * under one "counter sales" row (client_id null).
 */
export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const range = await reportRange(tenantId, req.url);
  const sales = await loadSales(tenantId, range);

  const byClient: Record<
    string,
    {
      clientId: string | null;
      clientName: string | null;
      revenueBeforeTax: number;
      revenueTotal: number;
      invoiceCount: number;
      posCount: number;
      creditNoteCount: number;
    }
  > = {};

  for (const doc of sales) {
    const key = doc.clientId ?? "";
    const c = (byClient[key] ??= {
      clientId: doc.clientId,
      clientName: doc.clientName,
      revenueBeforeTax: 0,
      revenueTotal: 0,
      invoiceCount: 0,
      posCount: 0,
      creditNoteCount: 0,
    });
    c.revenueBeforeTax += doc.ht;
    c.revenueTotal += doc.ttc;
    if (doc.kind === "invoice") c.invoiceCount += 1;
    else if (doc.kind === "pos") c.posCount += 1;
    else c.creditNoteCount += 1;
  }

  const result = Object.values(byClient).sort((a, b) => b.revenueTotal - a.revenueTotal);
  return NextResponse.json(toSnakeCase(result));
});
