import { NextResponse } from "next/server";
import { withAdmin, toSnakeCase } from "@/lib/api-utils";
import { staffBalances } from "@/lib/pos-shortage";

/** What each employee owes the business. Admins only: it is about people's pay. */
export const GET = withAdmin(async (_req, { tenantId }) => {
  return NextResponse.json(toSnakeCase(await staffBalances(tenantId)));
});
