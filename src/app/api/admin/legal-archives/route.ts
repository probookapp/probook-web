import { NextResponse } from "next/server";
import { withSuperAdmin } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";

// The accounting records kept after a business was deleted (lib/tenant-data.ts).
// Listed without their content: that is served, audited, by /download.
export const GET = withSuperAdmin(async () => {
  const archives = await prisma.legalArchive.findMany({
    select: {
      id: true,
      tenantId: true,
      tenantName: true,
      tenantSlug: true,
      summary: true,
      deletedBy: true,
      dataRequestId: true,
      retainUntil: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(toSnakeCase(archives));
});
