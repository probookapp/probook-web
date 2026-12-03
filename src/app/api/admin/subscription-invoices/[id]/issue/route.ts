import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { issueIfPossible } from "@/lib/platform-invoices";

// Issue a paid invoice that could not be issued when it was paid (the seller
// identity was incomplete then), or one paid before invoices were issued.
export const POST = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { send_email?: boolean };
  const issue = await issueIfPossible(id, { sendEmail: typeof body.send_email === "boolean" ? body.send_email : undefined });
  if (!issue.issued) {
    const status = issue.reason === "not_found" ? 404 : 409;
    return NextResponse.json({ error: "Cannot issue this invoice", code: issue.reason, missing: issue.missing }, { status });
  }
  const invoice = await prisma.subscriptionInvoice.findUnique({ where: { id } });
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_invoice.issue",
    targetType: "subscription_invoice",
    targetId: id,
    tenantId: invoice?.tenantId,
    metadata: { legalNumber: issue.legalNumber },
    ipAddress: getClientIp(req),
  });
  return NextResponse.json(toSnakeCase({ ...invoice, issue }));
});
