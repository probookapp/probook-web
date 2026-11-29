import { NextResponse } from "next/server";
import { withAdmin } from "@/lib/api-utils";
import { prisma } from "@/lib/db";

/** Remove a repayment recorded by mistake: the amount is owed again. */
export const DELETE = withAdmin(async (_req, { tenantId, params }) => {
  const { count } = await prisma.staffRepayment.deleteMany({ where: { tenantId, id: params?.id ?? "" } });
  if (count === 0) return NextResponse.json({ error: "Repayment not found" }, { status: 404 });
  return new NextResponse(null, { status: 204 });
});
