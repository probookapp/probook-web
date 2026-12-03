import { NextRequest, NextResponse } from "next/server";
import { withPlatformAdmin, withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { prisma } from "@/lib/db";
import { buildTenantExportArchive } from "@/lib/tenant-data";
import { storePrivateFile } from "@/lib/storage";
import { toSnakeCase, parseListPagination, nextCursorOf } from "@/lib/api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { createDataRequestSchema } from "@/lib/validations";

export const GET = withPlatformAdmin(async (req: NextRequest) => {
  const include = {
    tenant: {
      select: { id: true, name: true, slug: true },
    },
  } as const;

  // Never expose filePath here: it holds the full tenant export (base64 data
  // URL). Downloads go through the super-admin-only /download route.
  const sanitize = <T extends { filePath: string | null }>(dataRequests: T[]) =>
    dataRequests.map(({ filePath, ...rest }) => ({
      ...rest,
      hasExport: Boolean(filePath),
    }));

  // Opt-in cursor pagination (audit ADM-13): same sanitized projection
  // (scalars + tenant reference, filePath stripped), keyset order.
  const page = parseListPagination(req);
  if (page) {
    const cursorId = page.cursor
      ? (await prisma.dataRequest.findUnique({
          where: { id: page.cursor },
          select: { id: true },
        }))?.id ?? null
      : null;
    const dataRequests = await prisma.dataRequest.findMany({
      include,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: page.limit,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    return NextResponse.json(
      toSnakeCase({
        data: sanitize(dataRequests),
        nextCursor: nextCursorOf(dataRequests, page.limit),
      })
    );
  }

  const dataRequests = await prisma.dataRequest.findMany({
    include,
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(toSnakeCase(sanitize(dataRequests)));
});

export const POST = withSuperAdmin(async (req: NextRequest, ctx) => {
  const body = await validateBody(req, createDataRequestSchema);
  if (isValidationError(body)) return body;
  const { tenant_id, request_type, notes } = body;

  let dataRequest = await prisma.dataRequest.create({
    data: {
      tenantId: tenant_id,
      requestType: request_type,
      requestedBy: ctx.adminId,
      notes: notes || null,
      status: "processing",
    },
  });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "data_request.create",
    targetType: "data_request",
    targetId: dataRequest.id,
    tenantId: tenant_id,
    metadata: { requestType: request_type },
    ipAddress: getClientIp(req),
  });

  // For export type, process immediately
  if (request_type === "export") {
    try {
      // Every table the business owns (see lib/tenant-data.ts): the old
      // export left out delivery notes, purchases, the till, stock, variants
      // and credit notes.
      const archive = await buildTenantExportArchive(tenant_id);
      if (!archive) throw new Error("Tenant not found");
      // On R2, not in the database row: a large business's export used to be
      // one base64 string in one column, past what a row or a response holds.
      const filePath = await storePrivateFile(
        tenant_id,
        "exports",
        `export-${new Date().toISOString().slice(0, 10)}.zip`,
        archive,
        "application/zip"
      );

      dataRequest = await prisma.dataRequest.update({
        where: { id: dataRequest.id },
        data: {
          status: "completed",
          completedAt: new Date(),
          filePath,
        },
      });
    } catch (error) {
      console.error("Data export failed:", error);
      dataRequest = await prisma.dataRequest.update({
        where: { id: dataRequest.id },
        data: {
          status: "failed",
          notes: `${notes || ""}\nExport failed: ${error instanceof Error ? error.message : "Unknown error"}`,
        },
      });
    }
  }

  // Strip the export payload from the response — it is only served via the
  // super-admin-only /download route.
  const { filePath, ...rest } = dataRequest;
  return NextResponse.json(toSnakeCase({ ...rest, hasExport: Boolean(filePath) }), { status: 201 });
});
