import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { posCashMovementSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";
import { localDay } from "@/lib/pos-closures";
import { tenantTimeZone } from "@/lib/report-range";

export const POST = withAuth(async (req, { tenantId, session: authSession }) => {
  const denied = await requirePermission(authSession, "pos", "create");
  if (denied) return denied;
  const body = await validateBody(req, posCashMovementSchema);
  if (isValidationError(body)) return body;
  // The owner's drawing is the treasury's business, recorded by an admin only.
  if (body.owner && authSession.role !== "admin") {
    return NextResponse.json({ error: "Forbidden: admin access required" }, { status: 403 });
  }

  // The movement must land in this tenant's session, and only while it's OPEN —
  // a closed session's counted drawer must never change after the fact.
  const posSession = await prisma.posSession.findFirst({
    where: { tenantId, id: body.session_id },
    select: { status: true },
  });
  if (!posSession) {
    return NextResponse.json({ error: "Session not found" }, { status: 400 });
  }
  if (posSession.status !== "OPEN") {
    return NextResponse.json(
      { error: "Cannot record a cash movement on a closed session" },
      { status: 409 }
    );
  }

  const date = body.owner ? localDay(new Date(), await tenantTimeZone(tenantId)) : null;
  const movement = await prisma.$transaction(async (tx) => {
    const created = await tx.posCashMovement.create({
      data: {
        tenantId,
        sessionId: body.session_id,
        userId: authSession.userId,
        movementType: body.movement_type,
        amount: body.amount,
        reason: body.reason,
        reference: body.reference || null,
        source: body.owner ? "OWNER" : "MANUAL",
      },
    });
    // The drawer movement keeps the expected cash right at closing; the
    // treasury movement carries it in the cash journal, apart from expenses.
    if (date) {
      await tx.treasuryMovement.create({
        data: {
          tenantId,
          direction: body.movement_type,
          amount: body.amount,
          date: new Date(date),
          reason: body.reason,
          method: "especes",
          notes: body.reference || null,
          createdById: authSession.userId,
          posCashMovementId: created.id,
        },
      });
    }
    return created;
  });
  return NextResponse.json(toSnakeCase(movement));
});
