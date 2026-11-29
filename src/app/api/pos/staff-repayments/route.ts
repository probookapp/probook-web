import { NextResponse } from "next/server";
import { withAdmin, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { staffRepaymentSchema } from "@/lib/validations";
import { balanceOf } from "@/lib/pos-shortage";

/** An employee paying back what they owe, in money or held back from wages. */
export const POST = withAdmin(async (req, { tenantId, session }) => {
  const body = await validateBody(req, staffRepaymentSchema);
  if (isValidationError(body)) return body;

  const employee = await prisma.user.findFirst({
    where: { tenantId, id: body.user_id },
    select: { id: true },
  });
  if (!employee) return NextResponse.json({ error: "Employee not found" }, { status: 400 });

  // More than is owed would be the business owing the employee, which this
  // ledger has no way to pay back.
  const owed = await balanceOf(tenantId, employee.id);
  if (body.amount > owed + 0.0005) {
    return NextResponse.json({ error: "MORE_THAN_OWED", code: "MORE_THAN_OWED", owed }, { status: 409 });
  }

  const repayment = await prisma.staffRepayment.create({
    data: {
      tenantId,
      userId: employee.id,
      amount: body.amount,
      date: new Date(body.date),
      method: body.method,
      notes: body.notes?.trim() || null,
      createdById: session.userId,
    },
  });
  return NextResponse.json(toSnakeCase(repayment));
});
