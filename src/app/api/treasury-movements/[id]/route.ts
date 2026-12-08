import { NextResponse } from "next/server";
import { withAdmin, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { treasuryMovementSchema } from "@/lib/validations";

/** Correct a drawing or contribution recorded at the office. */
export const PUT = withAdmin(async (req, { tenantId, params }) => {
  const body = await validateBody(req, treasuryMovementSchema);
  if (isValidationError(body)) return body;
  const existing = await prisma.treasuryMovement.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, posCashMovementId: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // One taken from a till drawer is bound to that drawer's count: its amount,
  // direction and method stay as the till recorded them.
  const fromTill = !!existing.posCashMovementId;
  const updated = await prisma.treasuryMovement.update({
    where: { id: existing.id },
    data: {
      ...(fromTill
        ? {}
        : { direction: body.direction, amount: body.amount, method: body.method, date: new Date(body.date) }),
      reason: body.reason.trim(),
      notes: body.notes?.trim() || null,
    },
  });
  return NextResponse.json(toSnakeCase(updated));
});

/**
 * Delete a drawing recorded by mistake. One taken from a till drawer cannot
 * be: the drawer's movement is part of a counted session.
 */
export const DELETE = withAdmin(async (req, { tenantId, params }) => {
  const existing = await prisma.treasuryMovement.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, posCashMovementId: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.posCashMovementId) {
    return NextResponse.json({ error: "FROM_TILL", code: "FROM_TILL" }, { status: 409 });
  }
  await prisma.treasuryMovement.delete({ where: { id: existing.id } });
  return NextResponse.json({ success: true });
});
