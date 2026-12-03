import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toSnakeCase, withAuth } from "@/lib/api-utils";

// The invoices Probook issued to this business (lib/platform-invoices.ts):
// only issued ones — a payment request is not an invoice. For the business's
// administrators, who hold the subscription.
export const GET = withAuth(async (_req: NextRequest, ctx) => {
  if (ctx.session.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const invoices = await prisma.subscriptionInvoice.findMany({
    where: { tenantId: ctx.tenantId, legalNumber: { not: null } },
    select: { id: true, legalNumber: true, issuedAt: true, status: true, issuedData: true },
    orderBy: { issuedAt: "desc" },
  });
  // Credit notes sit with the invoices they cancel, in the same list.
  const creditNotes = await prisma.platformCreditNote.findMany({
    where: { tenantId: ctx.tenantId },
    select: { id: true, legalNumber: true, issuedAt: true, issuedData: true },
  });
  const all = [
    ...invoices.map((i) => ({ ...i, kind: "invoice" })),
    ...creditNotes.map((c) => ({ ...c, kind: "credit_note", status: "issued" })),
  ].sort((a, b) => (b.issuedAt?.getTime() ?? 0) - (a.issuedAt?.getTime() ?? 0));
  return NextResponse.json(toSnakeCase(all));
});
