import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { clientSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";

export const GET = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "clients", "view");
  if (denied) return denied;
  const client = await prisma.client.findFirst({ where: { tenantId, id: params?.id } });
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(client));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "clients", "edit");
  if (denied) return denied;
  const body = await validateBody(req, clientSchema);
  if (isValidationError(body)) return body;
  const client = await prisma.client.update({
    where: { tenantId, id: params?.id },
    data: {
      name: body.name,
      // A field the request leaves out keeps its stored value (undefined = no
      // change); only one sent empty is cleared.
      email: body.email !== undefined ? body.email || null : undefined,
      phone: body.phone !== undefined ? body.phone || null : undefined,
      address: body.address !== undefined ? body.address || null : undefined,
      city: body.city !== undefined ? body.city || null : undefined,
      postalCode: body.postal_code !== undefined ? body.postal_code || null : undefined,
      country: body.country !== undefined ? body.country || null : undefined,
      siret: body.siret !== undefined ? body.siret || null : undefined,
      vatNumber: body.vat_number !== undefined ? body.vat_number || null : undefined,
      nis: body.nis !== undefined ? body.nis || null : undefined,
      art: body.art !== undefined ? body.art || null : undefined,
      // Left alone when the caller does not send them (older offline clients).
      isConsumer: body.is_consumer ?? undefined,
      legalForm: body.legal_form !== undefined ? body.legal_form || null : undefined,
      activity: body.activity !== undefined ? body.activity || null : undefined,
      notes: body.notes !== undefined ? body.notes || null : undefined,
      defaultPaymentMethod: body.default_payment_method,
    },
  });
  return NextResponse.json(toSnakeCase(client));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "clients", "delete");
  if (denied) return denied;
  const clientId = params?.id as string;

  // Credit notes reference the client with ON DELETE RESTRICT, so a client that
  // only has a credit note (e.g. a POS walk-in refund) must be counted here too,
  // otherwise prisma.client.delete throws a raw P2003 surfaced as a 500.
  const refCount = await prisma.quote.count({ where: { tenantId, clientId } })
    + await prisma.invoice.count({ where: { tenantId, clientId } })
    + await prisma.deliveryNote.count({ where: { tenantId, clientId } })
    + await prisma.creditNote.count({ where: { tenantId, clientId } });

  if (refCount > 0) {
    return NextResponse.json(
      { error: "Cannot delete client with existing quotes, invoices, delivery notes, or credit notes" },
      { status: 409 }
    );
  }

  await prisma.client.delete({ where: { tenantId, id: clientId } });
  return new NextResponse(null, { status: 204 });
});
