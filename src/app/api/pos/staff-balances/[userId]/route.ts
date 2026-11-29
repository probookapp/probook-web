import { NextResponse } from "next/server";
import { withAdmin, toSnakeCase } from "@/lib/api-utils";
import { staffLedger } from "@/lib/pos-shortage";

/** One employee's charges and repayments, with the running balance. */
export const GET = withAdmin(async (_req, { tenantId, params }) => {
  const ledger = await staffLedger(tenantId, params?.userId ?? "");
  if (!ledger) return NextResponse.json({ error: "Employee not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(ledger));
});
