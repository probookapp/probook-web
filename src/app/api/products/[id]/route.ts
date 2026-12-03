import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { applyStockChange, getProductQuantities } from "@/lib/stock";
import { validateBody, isValidationError } from "@/lib/validate";
import { updateProductSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";
import { withBundleDetails } from "@/lib/bundles-server";

// A field the request left out stays as stored (undefined); one sent empty is cleared.
const orNull = (v: string | null | undefined) => (v === undefined ? undefined : v || null);

export const GET = withAuth(async (req, { tenantId, params }) => {
  const product = await prisma.product.findFirst({
    where: { tenantId, id: params?.id },
    include: { category: true, prices: true, variants: true },
  });
  if (!product) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // On-hand is computed from stock_levels; response shape is unchanged.
  const { byProduct, byVariant, byProductVariants } = await getProductQuantities(prisma, tenantId, {
    productIds: [product.id],
  });
  const [withDetails] = await withBundleDetails(prisma, tenantId, [
    {
      ...product,
      quantity: byProduct.get(product.id) ?? 0,
      ...(product.hasVariants ? { variantsQuantity: byProductVariants.get(product.id) ?? 0 } : {}),
      variants: product.variants.map((v) => ({ ...v, quantity: byVariant.get(v.id) ?? 0 })),
    },
  ]);
  return NextResponse.json(toSnakeCase(withDetails));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "products", "edit");
  if (denied) return denied;
  // Only what the request carries is written: a field left out keeps its
  // stored value (updateProductSchema has no defaults to fill it in).
  const body = await validateBody(req, updateProductSchema);
  if (isValidationError(body)) return body;
  const hasQuantity = body.quantity !== undefined && body.quantity !== null;
  const productId = params?.id as string;

  const existing = await prisma.product.findFirst({
    where: { tenantId, id: productId },
    select: { id: true, isBundle: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Only treat quantity as a stock adjustment when it was actually sent. The
  // baseline it diffs against is the computed on-hand sum from stock_levels.
  const { byProduct: baseline } = await getProductQuantities(prisma, tenantId, {
    productIds: [productId],
  });
  // A pack has no shelf of its own: the count shown for it is what its
  // components make up, never something to adjust.
  const quantityDelta =
    hasQuantity && !existing.isBundle ? (body.quantity ?? 0) - (baseline.get(productId) ?? 0) : 0;

  const product = await prisma.$transaction(async (tx) => {
    // Sent prices are the full list: delete the stored ones and recreate
    // atomically. No prices in the request leaves them alone.
    if (body.prices !== undefined) {
      await tx.productPrice.deleteMany({ where: { productId, tenantId } });
    }

    // Record a manual adjustment for a direct quantity edit. applyStockChange sets
    // the new balance, so quantity is intentionally omitted from the update below.
    if (quantityDelta !== 0) {
      await applyStockChange(tx, {
        tenantId,
        productId,
        type: "adjustment",
        quantityChange: quantityDelta,
        reason: "manual edit",
        referenceType: "manual",
        userId: session.userId,
      });
    }

    return tx.product.update({
      where: { tenantId, id: productId },
      data: {
        designation: body.designation,
        description: orNull(body.description),
        descriptionHtml: orNull(body.description_html),
        unitPrice: body.unit_price,
        taxRate: body.tax_rate,
        unit: body.unit !== undefined ? body.unit || "unit" : undefined,
        reference: orNull(body.reference),
        barcode: orNull(body.barcode),
        isService: existing.isBundle ? false : body.is_service,
        categoryId: orNull(body.category_id),
        purchasePrice: body.purchase_price,
        hasVariants: body.has_variants,
        prices: body.prices?.length ? {
          create: body.prices.map((p: { label: string; price: number }) => ({
            tenantId,
            label: p.label,
            price: p.price,
          })),
        } : undefined,
      },
      include: { prices: true, variants: true },
    });
  });

  // Attach the post-update computed on-hand so the response shape (and value)
  // matches what the aggregate column used to report.
  const { byProduct, byVariant, byProductVariants } = await getProductQuantities(prisma, tenantId, {
    productIds: [productId],
  });
  const [withDetails] = await withBundleDetails(prisma, tenantId, [
    {
      ...product,
      quantity: byProduct.get(productId) ?? 0,
      ...(product.hasVariants ? { variantsQuantity: byProductVariants.get(productId) ?? 0 } : {}),
      variants: product.variants.map((v) => ({ ...v, quantity: byVariant.get(v.id) ?? 0 })),
    },
  ]);
  return NextResponse.json(toSnakeCase(withDetails));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "products", "delete");
  if (denied) return denied;
  const productId = params?.id as string;

  // Prevent deleting products referenced in purchase orders
  const poLineCount = await prisma.purchaseOrderLine.count({
    where: { productId, order: { tenantId } },
  });
  if (poLineCount > 0) {
    return NextResponse.json(
      { error: "Cannot delete product with existing purchase orders" },
      { status: 409 }
    );
  }

  // Deleting a component would silently change what a pack is made of.
  const packCount = await prisma.bundleComponent.count({ where: { tenantId, productId } });
  if (packCount > 0) {
    return NextResponse.json(
      { error: "Cannot delete a product used in a pack", code: "PRODUCT_IN_BUNDLE" },
      { status: 409 }
    );
  }

  await prisma.product.delete({ where: { tenantId, id: productId } });
  return new NextResponse(null, { status: 204 });
});
