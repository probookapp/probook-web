import { NextResponse } from "next/server";
import { withAdmin, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { treasuryMovementSchema } from "@/lib/validations";
import { reportRange } from "@/lib/report-range";

/**
 * The owner's drawings and contributions: money taken out of or put into the
 * business without being an expense or a sale. They move the cash journal and
 * no profit figure. Admin only: what the owner takes is not the staff's to see
 * or to record.
 */
export const GET = withAdmin(async (req, { tenantId }) => {
  const range = await reportRange(tenantId, req.url);
  const movements = await prisma.treasuryMovement.findMany({
    where: { tenantId, date: range.dates },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: {
      createdBy: { select: { displayName: true, username: true } },
      posCashMovement: { select: { sessionId: true, session: { select: { register: { select: { name: true } } } } } },
    },
  });
  return NextResponse.json(toSnakeCase(movements));
});

export const POST = withAdmin(async (req, { tenantId, session }) => {
  const body = await validateBody(req, treasuryMovementSchema);
  if (isValidationError(body)) return body;
  const movement = await prisma.treasuryMovement.create({
    data: {
      tenantId,
      direction: body.direction,
      amount: body.amount,
      date: new Date(body.date),
      reason: body.reason.trim(),
      method: body.method,
      notes: body.notes?.trim() || null,
      createdById: session.userId,
    },
  });
  return NextResponse.json(toSnakeCase(movement));
});
