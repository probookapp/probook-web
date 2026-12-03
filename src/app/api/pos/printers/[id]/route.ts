import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { updatePosPrinterSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "pos", "edit");
  if (denied) return denied;
  const body = await validateBody(req, updatePosPrinterSchema);
  if (isValidationError(body)) return body;
  const existing = await prisma.posPrinterConfig.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true, registerId: true, isDefault: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // A field left out keeps its stored value: toggling one flag must not detach
  // the printer from its register or reset its paper width.
  const registerId = body.register_id !== undefined ? body.register_id || null : existing.registerId;
  const isDefault = body.is_default ?? existing.isDefault;
  // A register from another business would attach this printer across the
  // tenant boundary.
  if (registerId && !(await prisma.posRegister.findFirst({ where: { tenantId, id: registerId }, select: { id: true } }))) {
    return NextResponse.json({ error: "Register not found" }, { status: 400 });
  }

  const config = await prisma.$transaction(async (tx) => {
    // Being the default clears the default flag on the register's others.
    if (isDefault) {
      await tx.posPrinterConfig.updateMany({
        where: { tenantId, registerId, id: { not: existing.id } },
        data: { isDefault: false },
      });
    }
    return tx.posPrinterConfig.update({
      where: { tenantId, id: existing.id },
      data: {
        registerId,
        printerName: body.printer_name,
        connectionType: body.connection_type,
        connectionAddress: body.connection_address,
        paperWidth: body.paper_width,
        isDefault: body.is_default,
        isActive: body.is_active,
      },
    });
  });
  return NextResponse.json(toSnakeCase(config));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "pos", "delete");
  if (denied) return denied;
  await prisma.posPrinterConfig.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
