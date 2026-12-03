import { NextRequest, NextResponse } from "next/server";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";

// Hands out a deleted business's accounting records (to its former owner, or
// to a tax inspection): every download is in the audit trail.
export const GET = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const archive = await prisma.legalArchive.findUnique({
    where: { id },
    select: { data: true, tenantId: true, tenantSlug: true },
  });
  if (!archive) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "legal_archive.download",
    targetType: "legal_archive",
    targetId: id,
    metadata: { tenantSlug: archive.tenantSlug },
    ipAddress: getClientIp(req),
  });

  return new NextResponse(archive.data, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="archive-legale-${archive.tenantSlug}.json"`,
    },
  });
});
