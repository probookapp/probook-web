import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { withPlatformAdmin } from "@/lib/admin-api-utils";

export const GET = withPlatformAdmin(async (req: NextRequest) => {
  const { searchParams } = new URL(req.url);
  const action = searchParams.get("action");
  const adminId = searchParams.get("adminId");
  const tenantId = searchParams.get("tenantId");
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const page = parseInt(searchParams.get("page") || "1");
  const limit = parseInt(searchParams.get("limit") || "50");

  const where: Record<string, unknown> = {};
  if (action) where.action = { contains: action };
  if (adminId) where.actorId = adminId;
  if (tenantId) where.tenantId = tenantId;
  // Date range over createdAt: "to" is inclusive of the whole day chosen.
  if (from || to) {
    const createdAt: Record<string, Date> = {};
    if (from) createdAt.gte = new Date(from);
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      createdAt.lte = end;
    }
    where.createdAt = createdAt;
  }

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  // actorId is polymorphic (no FK): resolve admin display names in a batch
  const adminActorIds = [...new Set(logs.filter((l) => l.actorType === "platform_admin").map((l) => l.actorId))];
  const admins = adminActorIds.length > 0
    ? await prisma.platformAdmin.findMany({
        where: { id: { in: adminActorIds } },
        select: { id: true, displayName: true },
      })
    : [];
  const adminMap = new Map(admins.map((a) => [a.id, a.displayName]));

  // Look up tenant names for logs that have tenantId
  const tenantIds = [...new Set(logs.map((l) => l.tenantId).filter(Boolean))] as string[];
  const tenants = tenantIds.length > 0
    ? await prisma.tenant.findMany({
        where: { id: { in: tenantIds } },
        select: { id: true, name: true },
      })
    : [];
  const tenantMap = new Map(tenants.map((t) => [t.id, t.name]));

  // What each row acted on, by name. Most events record only an id, so the log
  // read "feature_flag (45975f59...)"; one batched lookup per kind names it.
  // A row deleted since keeps its id (or the name its event recorded).
  const idsOf = (type: string) =>
    [...new Set(logs.filter((l) => l.targetType === type && l.targetId).map((l) => l.targetId!))];
  const [plans, features, invoices, coupons, announcements, users, targetTenants, subs] = await Promise.all([
    prisma.plan.findMany({ where: { id: { in: idsOf("plan") } }, select: { id: true, name: true, nameTranslations: true } }),
    prisma.featureFlag.findMany({ where: { id: { in: idsOf("feature_flag") } }, select: { id: true, key: true } }),
    prisma.subscriptionInvoice.findMany({ where: { id: { in: idsOf("subscription_invoice") } }, select: { id: true, invoiceNumber: true } }),
    prisma.coupon.findMany({ where: { id: { in: idsOf("coupon") } }, select: { id: true, code: true } }),
    prisma.announcement.findMany({ where: { id: { in: idsOf("announcement") } }, select: { id: true, title: true } }),
    prisma.user.findMany({ where: { id: { in: idsOf("user") } }, select: { id: true, username: true } }),
    prisma.tenant.findMany({ where: { id: { in: idsOf("tenant") } }, select: { id: true, name: true } }),
    prisma.subscription.findMany({ where: { id: { in: idsOf("subscription") } }, select: { id: true, plan: { select: { name: true, nameTranslations: true } } } }),
  ]);
  const targetNames = new Map<string, string>([
    ...plans.map((p) => [p.id, p.name] as [string, string]),
    ...features.map((f) => [f.id, f.key] as [string, string]),
    ...invoices.map((i) => [i.id, i.invoiceNumber] as [string, string]),
    ...coupons.map((c) => [c.id, c.code] as [string, string]),
    ...announcements.map((a) => [a.id, a.title] as [string, string]),
    ...users.map((u) => [u.id, u.username] as [string, string]),
    ...targetTenants.map((t) => [t.id, t.name] as [string, string]),
    ...subs.map((s) => [s.id, s.plan.name] as [string, string]),
  ]);
  // Plan names are shown in the reader's language, like everywhere else.
  const planTranslations = new Map<string, unknown>([
    ...plans.map((p) => [p.id, p.nameTranslations] as [string, unknown]),
    ...subs.map((s) => [s.id, s.plan.nameTranslations] as [string, unknown]),
  ]);

  const enriched = logs.map((log) => ({
    targetName: log.targetId ? targetNames.get(log.targetId) ?? null : null,
    targetNameTranslations:
      log.targetId ? planTranslations.get(log.targetId) ?? null : null,
    id: log.id,
    actorType: log.actorType,
    actorId: log.actorId,
    actorName: adminMap.get(log.actorId) || log.actorId,
    action: log.action,
    targetType: log.targetType,
    targetId: log.targetId,
    tenantId: log.tenantId,
    tenantName: log.tenantId ? tenantMap.get(log.tenantId) || null : null,
    metadata: log.metadata,
    ipAddress: log.ipAddress,
    createdAt: log.createdAt,
  }));

  return NextResponse.json(toSnakeCase({ data: enriched, total, page, limit }));
});
