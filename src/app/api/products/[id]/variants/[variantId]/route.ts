import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { applyStockChange, getProductQuantities } from "@/lib/stock";
import { validateBody, isValidationError } from "@/lib/validate";
import { updateProductVariantSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";

export const GET = withAuth(async (req, { tenantId, params }) => {
  const variant = await prisma.productVariant.findFirst({
    where: { tenantId, id: params?.variantId, productId: params?.id },
  });
  if (!variant) return NextResponse.json({ error: "Variant not found" }, { status: 404 });
  // On-hand is computed from stock_levels; response shape is unchanged.
  const { byVariant } = await getProductQuantities(prisma, tenantId, {
    variantIds: [variant.id],
  });
  return NextResponse.json(
    toSnakeCase({ ...variant, quantity: byVariant.get(variant.id) ?? 0 })
  );
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "products", "edit");
  if (denied) return denied;
  const body = await validateBody(req, updateProductVariantSchema);
  if (isValidationError(body)) return body;

  const existing = await prisma.productVariant.findFirst({
    where: { tenantId, id: params?.variantId, productId: params?.id },
  });
  if (!existing) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  // Ensure barcode uniqueness within tenant (if changed)
  if (body.barcode && body.barcode !== existing.barcode) {
    const dupVariant = await prisma.productVariant.findFirst({
      where: { tenantId, barcode: body.barcode, id: { not: params?.variantId } },
    });
    if (dupVariant) {
      return NextResponse.json({ error: "Barcode already in use by another variant" }, { status: 400 });
    }
    const dupProduct = await prisma.product.findFirst({
      where: { tenantId, barcode: body.barcode },
    });
    if (dupProduct) {
      return NextResponse.json({ error: "Barcode already in use by a product" }, { status: 400 });
    }
  }

  // A direct quantity edit is recorded as a manual adjustment through the stock
  // ledger, diffed against the computed on-hand sum from stock_levels (the
  // single source of truth). Both run in one transaction.
  const { byVariant: baseline } = await getProductQuantities(prisma, tenantId, {
    variantIds: [existing.id],
  });
  const currentQuantity = baseline.get(existing.id) ?? 0;
  const newQuantity = body.quantity ?? currentQuantity;
  // A pack variant holds no stock of its own: its count is what its
  // components make up, never something to adjust.
  const pack = await prisma.product.findFirst({
    where: { tenantId, id: params?.id as string },
    select: { isBundle: true },
  });
  const quantityDelta = pack?.isBundle ? 0 : newQuantity - currentQuantity;

  const variant = await prisma.$transaction(async (tx) => {
    if (quantityDelta !== 0) {
      await applyStockChange(tx, {
        tenantId,
        productId: params?.id as string,
        variantId: existing.id,
        type: "adjustment",
        quantityChange: quantityDelta,
        reason: "manual edit",
        referenceType: "manual",
        userId: session.userId,
      });
    }

    return tx.productVariant.update({
      where: { id: params?.variantId },
      data: {
        // Only what the request carries changes; a field it leaves out keeps
        // its stored value rather than being erased.
        name: body.name,
        sku: body.sku !== undefined ? body.sku || null : existing.sku,
        barcode: body.barcode !== undefined ? body.barcode || null : existing.barcode,
        ...(body.attributes !== undefined ? { attributes: body.attributes } : {}),
        priceOverride: body.price_override !== undefined ? body.price_override : existing.priceOverride,
        isActive: body.is_active ?? existing.isActive,
      },
    });
  });
  // Attach the post-update computed on-hand (re-read so location-level clamping
  // is reflected exactly as the aggregate column used to).
  const { byVariant } = await getProductQuantities(prisma, tenantId, {
    variantIds: [existing.id],
  });
  return NextResponse.json(
    toSnakeCase({ ...variant, quantity: byVariant.get(existing.id) ?? 0 })
  );
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "products", "delete");
  if (denied) return denied;
  const existing = await prisma.productVariant.findFirst({
    where: { tenantId, id: params?.variantId, productId: params?.id },
  });
  if (!existing) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  // A pack sells this exact variant: deleting it would empty the pack of it.
  const inPack = await prisma.bundleComponent.count({ where: { tenantId, variantId: existing.id } });
  if (inPack > 0) {
    return NextResponse.json(
      { error: "Cannot delete a variant used in a pack", code: "PRODUCT_IN_BUNDLE" },
      { status: 409 }
    );
  }

  await prisma.productVariant.delete({ where: { id: params?.variantId } });

  // Check if any variants remain — if not, unmark hasVariants
  const remainingCount = await prisma.productVariant.count({
    where: { tenantId, productId: params?.id },
  });
  if (remainingCount === 0) {
    await prisma.product.update({
      where: { tenantId, id: params?.id },
      data: { hasVariants: false },
    });
  }

  return new NextResponse(null, { status: 204 });
});
