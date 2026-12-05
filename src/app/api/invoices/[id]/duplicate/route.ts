import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { requirePermission } from "@/lib/permissions-server";
import { allocateDocumentNumber } from "@/lib/document-numbering";
import { formatInvoiceNumber, invoiceCopyData } from "@/lib/invoice-copy";

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export const POST = withAuth(async (req, { session, tenantId, params }) => {
  const denied = await requirePermission(session, "invoices", "create");
  if (denied) return denied;

  const original = await prisma.invoice.findFirst({
    where: { tenantId, id: params?.id },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  if (!original) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const settings = await prisma.companySettings.findFirst({ where: { tenantId } });
  const paymentTerms = settings?.defaultPaymentTerms ?? 30;

  // Atomic number allocation + create (audit SALE-1); retried on a unique
  // violation (e.g. counter manually rewound in settings).
  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; ; attempt++) {
    try {
      const duplicate = await prisma.$transaction(async (tx) => {
        const nextNum = await allocateDocumentNumber(tx, tenantId, "nextInvoiceNumber");

        return tx.invoice.create({
          data: {
            ...invoiceCopyData(original),
            tenantId,
            invoiceNumber: formatInvoiceNumber(settings?.invoicePrefix, nextNum),
            status: "DRAFT",
            issueDate: new Date(),
            dueDate: new Date(Date.now() + paymentTerms * 24 * 60 * 60 * 1000),
          },
          include: { lines: { orderBy: { position: "asc" } }, client: true, payments: true },
        });
      });

      return NextResponse.json(toSnakeCase(duplicate));
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= MAX_ATTEMPTS - 1) throw err;
    }
  }
});
