import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";

export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  const invoices = await prisma.invoice.findMany({
    where: { tenantId, status: "ISSUED" },
    include: {
      client: true,
      payments: true,
      // An issued credit note takes off what the client owes, as a payment would.
      creditNotes: { where: { status: "ISSUED" }, select: { total: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const now = new Date();

  const result = invoices
    .map((inv) => {
      const totalPaid = inv.payments.reduce((sum, p) => sum + num(p.amount), 0);
      const credited = inv.creditNotes.reduce((sum, c) => sum + num(c.total), 0);
      // The client owes the stamp duty on top of the TTC total, as on the invoice page.
      const remaining = num(inv.total) + num(inv.stampDuty) - credited - totalPaid;
      const dueDate = new Date(inv.dueDate);
      const daysOverdue = Math.max(
        0,
        Math.floor((now.getTime() - dueDate.getTime()) / 86400000)
      );
      return {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        clientName: inv.client.name,
        issueDate: inv.issueDate.toISOString(),
        dueDate: inv.dueDate.toISOString(),
        total: remaining,
        daysOverdue,
      };
    })
    // Below a centime, a balance is settled.
    .filter((item) => item.total > 0.005);

  return NextResponse.json(toSnakeCase(result));
});
