import { NextResponse } from "next/server";
import { withAdmin } from "@/lib/api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { posShortageSchema } from "@/lib/validations";
import { settleShortage, unsettleShortage, ShortageError } from "@/lib/pos-shortage";

// Settling a shortage decides whose loss it is — the business's or an
// employee's — so it is the owner's call: admins only.

export const POST = withAdmin(async (req, { tenantId, session, params }) => {
  const body = await validateBody(req, posShortageSchema);
  if (isValidationError(body)) return body;
  try {
    await settleShortage(tenantId, params?.sessionId ?? "", session.userId, body);
  } catch (error) {
    if (error instanceof ShortageError) {
      return NextResponse.json({ error: error.code, code: error.code }, { status: error.status });
    }
    throw error;
  }
  return NextResponse.json({ ok: true });
});

export const DELETE = withAdmin(async (_req, { tenantId, params }) => {
  try {
    await unsettleShortage(tenantId, params?.sessionId ?? "");
  } catch (error) {
    if (error instanceof ShortageError) {
      return NextResponse.json({ error: error.code, code: error.code }, { status: error.status });
    }
    throw error;
  }
  return new NextResponse(null, { status: 204 });
});
