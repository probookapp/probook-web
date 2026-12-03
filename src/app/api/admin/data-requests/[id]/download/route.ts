import { NextRequest, NextResponse } from "next/server";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";
import { readPrivateFile } from "@/lib/storage";

export const GET = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  const dataRequest = await prisma.dataRequest.findUnique({
    where: { id },
    select: { filePath: true, tenantId: true, status: true },
  });

  if (!dataRequest) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!dataRequest.filePath) {
    return NextResponse.json({ error: "No export file available" }, { status: 404 });
  }

  // Audit-log every export download — this hands out the full tenant dataset.
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "data_request.download_export",
    targetType: "data_request",
    targetId: id,
    tenantId: dataRequest.tenantId,
    ipAddress: getClientIp(req),
  });

  // A ZIP on R2 (or inline in tests); exports made before were a JSON data: URL.
  const bytes = await readPrivateFile(dataRequest.filePath);
  if (!bytes) {
    return NextResponse.json({ error: "Export file is no longer available" }, { status: 404 });
  }
  const isZip = dataRequest.filePath.startsWith("r2:") || dataRequest.filePath.startsWith("data:application/zip");
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": isZip ? "application/zip" : "application/json",
      "Content-Disposition": `attachment; filename="tenant-${dataRequest.tenantId}-export.${isZip ? "zip" : "json"}"`,
      "Cache-Control": "private, no-store",
    },
  });
});
