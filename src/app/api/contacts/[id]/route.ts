import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { updateContactSchema } from "@/lib/validations";
import { requirePermission, userCan, forbidden } from "@/lib/permissions-server";

export const GET = withAuth(async (req, { tenantId, params, session }) => {
  // Contacts are readable from both the Clients and Phonebook modules.
  const canView =
    (await userCan(session, "clients", "view")) ||
    (await userCan(session, "phonebook", "view"));
  if (!canView) return forbidden();
  const contact = await prisma.clientContact.findFirst({ where: { tenantId, id: params?.id } });
  if (!contact) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(contact));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "clients", "edit");
  if (denied) return denied;
  const body = await validateBody(req, updateContactSchema);
  if (isValidationError(body)) return body;

  const existing = await prisma.clientContact.findFirst({
    where: { tenantId, id: params?.id },
    select: { id: true },
  });
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Validate the client belongs to this tenant before re-linking (audit TEN-1).
  if (body.client_id !== undefined) {
    const client = await prisma.client.findFirst({
      where: { tenantId, id: body.client_id },
      select: { id: true },
    });
    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 400 });
    }
  }

  // A field left out keeps its stored value (undefined); one sent empty is cleared.
  const orNull = (v: string | null | undefined) => (v === undefined ? undefined : v || null);
  const contact = await prisma.clientContact.update({
    where: { tenantId, id: existing.id },
    data: {
      clientId: body.client_id,
      name: body.name,
      role: orNull(body.role),
      email: orNull(body.email),
      phone: orNull(body.phone),
      isPrimary: body.is_primary,
    },
  });
  return NextResponse.json(toSnakeCase(contact));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "clients", "delete");
  if (denied) return denied;
  await prisma.clientContact.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
