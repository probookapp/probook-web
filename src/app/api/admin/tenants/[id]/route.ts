import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { situationOf } from "@/lib/tenant-situation";
import { UNSETTLED_INVOICE_STATUSES } from "@/lib/subscription-invoices";
import { toSnakeCase } from "@/lib/api-utils";
import { deleteTenantWithRetention } from "@/lib/tenant-data";
import {
  withPlatformAdmin,
  withSuperAdmin,
  logAuditEvent,
  getClientIp,
} from "@/lib/admin-api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { updateTenantSchema } from "@/lib/validations";

export const GET = withPlatformAdmin(async (_req, ctx) => {
  const id = ctx.params?.id;
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    include: {
      users: {
        select: {
          id: true,
          username: true,
          displayName: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      },
      subscriptions: {
        include: { plan: true, invoices: { select: { status: true } } },
        orderBy: { createdAt: "desc" },
      },
      subscriptionRequests: {
        orderBy: { createdAt: "desc" },
      },
      companySettings: true,
      onboardingSteps: true,
      _count: {
        select: { users: true },
      },
    },
  });
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }
  // Named like the list's field: the detail page read user_count and found
  // only the raw `_count`, so it always showed "-".
  const active = tenant.subscriptions.find((s) => s.status === "active");
  const situation = situationOf({
    status: tenant.status,
    trialEndsAt: tenant.trialEndsAt,
    subscriptionCount: tenant.subscriptions.length,
    active: active
      ? {
          priceAtPurchase: active.priceAtPurchase,
          hasUnsettledInvoice: active.invoices.some((i) =>
            (UNSETTLED_INVOICE_STATUSES as readonly string[]).includes(i.status)
          ),
        }
      : null,
  });
  return NextResponse.json({ ...toSnakeCase(tenant), user_count: tenant._count.users, situation });
});

export const PUT = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;
  const body = await validateBody(req, updateTenantSchema);
  if (isValidationError(body)) return body;

  const existing = await prisma.tenant.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  const tenant = await prisma.tenant.update({
    where: { id },
    data: {
      name: body.name ?? existing.name,
      slug: body.slug ?? existing.slug,
    },
  });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "tenant.update",
    targetType: "tenant",
    targetId: tenant.id,
    tenantId: tenant.id,
    metadata: { changes: body },
    ipAddress: getClientIp(req),
  });

  return NextResponse.json(toSnakeCase(tenant));
});

export const DELETE = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;

  const existing = await prisma.tenant.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  // Same path as an executed deletion request: accounting records kept 10
  // years, files removed from storage.
  const result = await deleteTenantWithRetention(id!, { deletedBy: ctx.adminId });

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "tenant.delete",
    targetType: "tenant",
    targetId: id,
    metadata: { name: existing.name, slug: existing.slug, legalArchiveId: result?.archiveId, files: result?.files },
    ipAddress: getClientIp(req),
  });

  return new NextResponse(null, { status: 204 });
});
