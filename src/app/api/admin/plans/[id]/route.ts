import { NextResponse } from "next/server";
import { invalidatePublicPlans } from "@/lib/public-plans";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import {
  withPlatformAdmin,
  withSuperAdmin,
  logAuditEvent,
  getClientIp,
} from "@/lib/admin-api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { updatePlanSchema } from "@/lib/validations";

export const GET = withPlatformAdmin(async (_req, ctx) => {
  const id = ctx.params?.id;
  const plan = await prisma.plan.findUnique({
    where: { id },
    include: {
      features: { include: { feature: true } },
      prices: true,
      quotas: true,
    },
  });
  if (!plan) {
    return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  }
  return NextResponse.json(toSnakeCase(plan));
});

export const PUT = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;
  const body = await validateBody(req, updatePlanSchema);
  if (isValidationError(body)) return body;

  const existing = await prisma.plan.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  }
  if (body.slug && body.slug !== existing.slug) {
    const taken = await prisma.plan.findUnique({ where: { slug: body.slug }, select: { id: true } });
    if (taken) {
      return NextResponse.json({ error: "A plan with this identifier already exists" }, { status: 409 });
    }
  }

  const plan = await prisma.plan.update({
    where: { id },
    data: {
      slug: body.slug ?? existing.slug,
      name: body.name ?? existing.name,
      description: body.description !== undefined ? body.description : existing.description,
      nameTranslations: body.name_translations !== undefined ? body.name_translations : existing.nameTranslations,
      descriptionTranslations: body.description_translations !== undefined ? body.description_translations : existing.descriptionTranslations,
      monthlyPrice: body.monthly_price ?? existing.monthlyPrice,
      yearlyPrice: body.yearly_price ?? existing.yearlyPrice,
      currency: body.currency ?? existing.currency,
      trialDays: body.trial_days ?? existing.trialDays,
      sortOrder: body.sort_order ?? existing.sortOrder,
      isActive: body.is_active ?? existing.isActive,
    },
  });

  // Replace PlanPrice rows if provided
  if (Array.isArray(body.prices)) {
    await prisma.planPrice.deleteMany({ where: { planId: id } });
    if (body.prices.length > 0) {
      await prisma.planPrice.createMany({
        data: body.prices.map((p: { currency: string; monthly_price: number; yearly_price: number }) => ({
          planId: id!,
          currency: p.currency,
          monthlyPrice: p.monthly_price,
          yearlyPrice: p.yearly_price,
        })),
      });
    }
  }

  // Replace PlanQuota rows if provided
  if (Array.isArray(body.quotas)) {
    await prisma.planQuota.deleteMany({ where: { planId: id } });
    if (body.quotas.length > 0) {
      await prisma.planQuota.createMany({
        data: body.quotas.map((q: { quota_key: string; limit_value: number }) => ({
          planId: id!,
          quotaKey: q.quota_key,
          limitValue: q.limit_value,
        })),
      });
    }
  }

  // Replace the plan's feature entitlements if provided
  if (Array.isArray(body.feature_ids)) {
    await prisma.planFeature.deleteMany({ where: { planId: id } });
    if (body.feature_ids.length > 0) {
      await prisma.planFeature.createMany({
        data: body.feature_ids.map((featureId: string) => ({ planId: id!, featureId })),
        skipDuplicates: true,
      });
    }
  }

  const result = await prisma.plan.findUnique({
    where: { id },
    include: { features: { include: { feature: true } }, prices: true, quotas: true },
  });

  invalidatePublicPlans();
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "plan.update",
    targetType: "plan",
    targetId: plan.id,
    metadata: { changes: body },
    ipAddress: getClientIp(req),
  });

  return NextResponse.json(toSnakeCase(result));
});

export const DELETE = withSuperAdmin(async (req, ctx) => {
  const id = ctx.params?.id;

  const existing = await prisma.plan.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  }

  await prisma.plan.update({
    where: { id },
    data: { isActive: false },
  });

  invalidatePublicPlans();
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "plan.delete",
    targetType: "plan",
    targetId: id,
    metadata: { slug: existing.slug },
    ipAddress: getClientIp(req),
  });

  return new NextResponse(null, { status: 204 });
});
