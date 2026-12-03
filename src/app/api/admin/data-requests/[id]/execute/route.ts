import { NextRequest, NextResponse } from "next/server";
import { withSuperAdmin, getClientIp } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { deleteTenantWithRetention } from "@/lib/tenant-data";

// Execute a GDPR "deletion" data request: permanently delete the tenant and all
// its data (cascades), then mark the request completed. Destructive and
// irreversible — super-admin only, gated on the request being in its reviewed
// ("processing") state, and requires re-typing the exact tenant name.
export const POST = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as { confirm_tenant_name?: string };

  const request = await prisma.dataRequest.findUnique({
    where: { id },
    include: { tenant: { select: { id: true, name: true } } },
  });

  if (!request) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (request.requestType !== "deletion") {
    return NextResponse.json({ error: "Only deletion requests can be executed" }, { status: 400 });
  }
  // The request lifecycle uses pending/processing/completed/failed (no
  // dedicated "approved" status); "processing" is the reviewed, in-progress
  // state, so only requests in that state may be executed.
  if (request.status !== "processing") {
    return NextResponse.json(
      { error: "Only requests in \"processing\" status can be executed" },
      { status: 400 }
    );
  }

  const tenantName = request.tenant?.name ?? null;

  // Server-side typed-name confirmation: the exact tenant name must be echoed
  // back before anything is deleted.
  if (!tenantName || body.confirm_tenant_name !== tenantName) {
    return NextResponse.json(
      { error: "confirm_tenant_name must exactly match the tenant name" },
      { status: 400 }
    );
  }

  // The accounting records the law requires keeping are archived for 10
  // years in the same transaction as the delete, then the business's files
  // are removed from storage (lib/tenant-data.ts). The data_request row goes
  // with the tenant, so the completion is recorded in the audit trail.
  const result = await deleteTenantWithRetention(request.tenantId, {
    deletedBy: ctx.adminId,
    dataRequestId: id,
  });
  if (!result) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.auditLog.create({
    data: {
      actorType: "platform_admin",
      actorId: ctx.adminId,
      action: "data_request.execute_deletion",
      targetType: "tenant",
      targetId: request.tenantId,
      metadata: JSON.stringify({ dataRequestId: id, tenantName, legalArchiveId: result.archiveId, files: result.files }),
      ipAddress: getClientIp(req),
    },
  });

  return NextResponse.json(
    toSnakeCase({ success: true, tenant_id: request.tenantId, legal_archive_id: result.archiveId, files: result.files })
  );
});
