import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";

/**
 * Who has ever run a till session, for the history's cashier filter. The
 * accounts list itself is admin-only; this says no more than the history does.
 */
export const GET = withAuth(async (_req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;

  const users = await prisma.user.findMany({
    where: { tenantId, posSessions: { some: {} } },
    select: { id: true, displayName: true, username: true },
    orderBy: { displayName: "asc" },
  });
  return NextResponse.json(
    toSnakeCase(users.map((u) => ({ id: u.id, name: u.displayName || u.username })))
  );
});
