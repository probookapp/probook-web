import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { validateBody, isValidationError } from "@/lib/validate";
import { expenseSchema } from "@/lib/validations";
import { requirePermission } from "@/lib/permissions-server";
import { resolveExpenseCategoryId } from "@/lib/expense-category-server";

const withCategory = {
  category: { select: { id: true, name: true } },
  createdBy: { select: { id: true, displayName: true } },
};

export const GET = withAuth(async (req, { tenantId, session, params }) => {
  const denied = await requirePermission(session, "expenses", "view");
  if (denied) return denied;
  const expense = await prisma.expense.findFirst({
    where: { tenantId, id: params?.id },
    include: withCategory,
  });
  if (!expense) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(toSnakeCase(expense));
});

export const PUT = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "expenses", "edit");
  if (denied) return denied;
  const body = await validateBody(req, expenseSchema);
  if (isValidationError(body)) return body;
  const categoryId = await resolveExpenseCategoryId(tenantId, body);
  const expense = await prisma.expense.update({
    where: { tenantId, id: params?.id },
    data: {
      name: body.name,
      amount: body.amount || 0,
      date: new Date(body.date),
      // A field the request leaves out keeps its stored value (undefined = no
      // change); only one sent empty is cleared.
      notes: body.notes !== undefined ? body.notes || null : undefined,
      // Left out by an older client: keep what was recorded. The author never
      // changes on an edit — who recorded it is a fact, not a field.
      ...(body.payment_method === undefined ? {} : { paymentMethod: body.payment_method }),
      // undefined means the caller said nothing about the heading, so keep it.
      ...(categoryId === undefined ? {} : { categoryId }),
    },
    include: withCategory,
  });
  return NextResponse.json(toSnakeCase(expense));
});

export const DELETE = withAuth(async (req, { tenantId, params, session }) => {
  const denied = await requirePermission(session, "expenses", "delete");
  if (denied) return denied;
  await prisma.expense.delete({ where: { tenantId, id: params?.id } });
  return new NextResponse(null, { status: 204 });
});
