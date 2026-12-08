import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { supplierSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";

export const GET = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "suppliers", "view");
  if (denied) return denied;
  const supplier = await prisma.supplier.findFirst({ where: { tenantId, id: params?.id } });
  if (!supplier) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(supplier));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "suppliers", "edit");
  if (denied) return denied;
  const body = await validateBody(req, supplierSchema);
  if (isValidationError(body)) return body;
  const supplier = await prisma.supplier.update({
    where: { tenantId, id: params?.id },
    data: {
      name: body.name,
      // A field the request leaves out keeps its stored value (undefined = no
      // change); only one sent empty is cleared.
      email: body.email !== undefined ? body.email || null : undefined,
      phone: body.phone !== undefined ? body.phone || null : undefined,
      address: body.address !== undefined ? body.address || null : undefined,
      notes: body.notes !== undefined ? body.notes || null : undefined,
      ...(body.opening_balance !== undefined ? { openingBalance: body.opening_balance } : {}),
      defaultPaymentMethod: body.default_payment_method,
    },
  });
  return NextResponse.json(toSnakeCase(supplier));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "suppliers", "delete");
  if (denied) return denied;
  const supplierId = params?.id as string;

  // Prevent deleting suppliers with purchase orders
  const purchaseCount = await prisma.purchaseOrder.count({
    where: { tenantId, supplierId },
  });
  if (purchaseCount > 0) {
    return NextResponse.json(
      { error: "Cannot delete supplier with existing purchase orders" },
      { status: 409 }
    );
  }
  // Nor one with an account history: payments, adjustments and returns would
  // be orphaned (and the foreign keys refuse it anyway).
  const [payments, adjustments, returns] = await Promise.all([
    prisma.supplierPayment.count({ where: { tenantId, supplierId } }),
    prisma.supplierAdjustment.count({ where: { tenantId, supplierId } }),
    prisma.supplierReturn.count({ where: { tenantId, supplierId } }),
  ]);
  if (payments + adjustments + returns > 0) {
    return NextResponse.json(
      { error: "Cannot delete supplier with account history" },
      { status: 409 }
    );
  }

  await prisma.supplier.delete({ where: { tenantId, id: supplierId } });
  return new NextResponse(null, { status: 204 });
});
