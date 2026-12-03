import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { notifyDocument } from "@/lib/platform-invoices";

// E-mail an issued invoice to the customer: one that was issued without being
// sent, or sent again on request.
export const POST = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const invoice = await prisma.subscriptionInvoice.findUnique({
    where: { id },
    select: { legalNumber: true, tenantId: true, creditNotes: { select: { id: true, legalNumber: true } } },
  });
  if (!invoice) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!invoice.legalNumber) {
    return NextResponse.json({ error: "Only an issued invoice can be sent." }, { status: 409 });
  }
  // Refunded: the credit note is the document the business is owed now.
  const note = invoice.creditNotes[0];
  const sent = note ? await notifyDocument("credit_note", note.id) : await notifyDocument("invoice", id);
  if (!sent) {
    return NextResponse.json(
      { error: "The e-mail could not be sent (no address on the customer's account, or the mail service refused it)." },
      { status: 502 }
    );
  }
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_invoice.send",
    targetType: "subscription_invoice",
    targetId: id,
    tenantId: invoice.tenantId,
    metadata: { legalNumber: note?.legalNumber ?? invoice.legalNumber },
    ipAddress: getClientIp(req),
  });
  return NextResponse.json({ sent: true });
});
