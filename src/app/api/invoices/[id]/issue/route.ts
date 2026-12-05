import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { issueInvoice } from "@/lib/invoice-issue";

// The steps themselves live in src/lib/invoice-issue.ts, shared with the
// recurring schedules that issue the invoices they produce.
export const POST = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "edit");
  if (denied) return denied;

  const result = await issueInvoice(tenantId, params?.id ?? "", session.userId);
  if (!result.ok) {
    // NOT_DRAFT is an internal distinction; the client has always only seen
    // VARIANT_REQUIRED as a code.
    const code = result.code === "VARIANT_REQUIRED" ? result.code : undefined;
    return NextResponse.json(
      code ? { error: result.error, code } : { error: result.error },
      { status: result.status }
    );
  }
  return NextResponse.json(toSnakeCase(result.invoice));
});
