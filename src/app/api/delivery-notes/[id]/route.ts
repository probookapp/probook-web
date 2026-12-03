import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { rejectInvalidLineVariants } from "@/lib/document-line-variants";
import { normalizeBundleLines } from "@/lib/bundles-server";
import { updateDeliveryNoteSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";
import { flattenTags, TAGS_INCLUDE } from "@/lib/document-tags";

interface DeliveryLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  description: string;
  description_html?: string | null;
  quantity: number;
  unit?: string;
  position?: number;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
}

export const GET = withAuth(async (req, { tenantId, session, params }) => {
  const denied = await requirePermission(session, "delivery_notes", "view");
  if (denied) return denied;
  const note = await prisma.deliveryNote.findFirst({
    where: { tenantId, id: params?.id },
    include: { lines: { orderBy: { position: "asc" } }, client: true, ...TAGS_INCLUDE },
  });
  if (!note) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(flattenTags(note)));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "delivery_notes", "edit");
  if (denied) return denied;
  const body = await validateBody(req, updateDeliveryNoteSchema);
  if (isValidationError(body)) return body;
  const badVariant = await rejectInvalidLineVariants(tenantId, body.lines ?? []);
  if (badVariant) return badVariant;
  // Packs arrive as a header plus its components; see src/lib/bundles-server.ts.
  const bundleLines = await normalizeBundleLines(tenantId, body.lines ?? [], { priced: false });
  if (bundleLines instanceof NextResponse) return bundleLines;

  // Tenant-scoped existence check BEFORE any write: without it the old code's
  // unscoped line deleteMany let any tenant wipe another tenant's delivery
  // note lines (audit SEC-3).
  const existing = await prisma.deliveryNote.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (
    body.client_id !== undefined &&
    !(await prisma.client.findFirst({ where: { tenantId, id: body.client_id }, select: { id: true } }))
  ) {
    return NextResponse.json({ error: "Client not found" }, { status: 400 });
  }

  // Only what the request carries is written: a field left out keeps its
  // stored value, and an edit without lines keeps the lines.
  const note = await prisma.deliveryNote.update({
    where: { tenantId, id: params?.id },
    data: {
      clientId: body.client_id,
      status: body.status,
      issueDate: body.issue_date !== undefined ? new Date(body.issue_date) : undefined,
      deliveryDate:
        body.delivery_date !== undefined ? (body.delivery_date ? new Date(body.delivery_date) : null) : undefined,
      deliveryAddress: body.delivery_address !== undefined ? body.delivery_address || null : undefined,
      notes: body.notes !== undefined ? body.notes || null : undefined,
      notesHtml: body.notes_html !== undefined ? body.notes_html || null : undefined,
      // Nested deleteMany + create in the SAME atomic update: a failure can no
      // longer leave the note with its lines deleted (audit SALE-3).
      ...(body.lines !== undefined
        ? {
            lines: {
              deleteMany: {},
              create: bundleLines.map((line: DeliveryLineInput, idx: number) => ({
                productId: line.product_id || null,
                variantId: line.variant_id || null,
                description: line.description,
                descriptionHtml: line.description_html || null,
                quantity: line.quantity,
                unit: line.unit || "unit",
                position: line.position ?? idx,
                isBundleHeader: line.is_bundle_header || false,
                bundleKey: line.bundle_key || null,
              })),
            },
          }
        : {}),
    },
    include: { lines: { orderBy: { position: "asc" } }, client: true, ...TAGS_INCLUDE },
  });

  return NextResponse.json(toSnakeCase(flattenTags(note)));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "delivery_notes", "delete");
  if (denied) return denied;
  await prisma.deliveryNote.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
