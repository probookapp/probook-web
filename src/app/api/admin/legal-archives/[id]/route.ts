import { NextRequest, NextResponse } from "next/server";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";
import { holdsAccountingRecords } from "@/lib/tenant-data-kinds";

// Erase an archive the law does not require: one holding no accounting record
// (a test account deleted before archives were skipped for those). One that
// holds invoices, payments or till records stays until its retention ends.
export const DELETE = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const archive = await prisma.legalArchive.findUnique({
    where: { id },
    select: { summary: true, tenantName: true, tenantSlug: true },
  });
  if (!archive) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (holdsAccountingRecords(archive.summary as Record<string, unknown>)) {
    return NextResponse.json(
      { error: "This archive holds accounting records the law requires keeping until its retention date." },
      { status: 409 }
    );
  }
  await prisma.legalArchive.delete({ where: { id } });
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "legal_archive.delete",
    targetType: "legal_archive",
    targetId: id,
    metadata: { name: archive.tenantName, slug: archive.tenantSlug },
    ipAddress: getClientIp(req),
  });
  return new NextResponse(null, { status: 204 });
});
