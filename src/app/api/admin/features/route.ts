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
import { createFeatureSchema } from "@/lib/validations";
import { ALL_FEATURE_KEYS } from "@/lib/feature-keys";

export const GET = withPlatformAdmin(async () => {
  const features = await prisma.featureFlag.findMany({
    include: {
      planFeatures: { include: { plan: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  // `controls_access` says whether the gate reads this key at all. A row the
  // code never consults (an old "quotes" flag, a typo) looks exactly like a
  // real restriction on the admin page while restricting nothing.
  return NextResponse.json(
    (toSnakeCase(features) as unknown as Record<string, unknown>[]).map((f) => ({
      ...f,
      controls_access: (ALL_FEATURE_KEYS as readonly string[]).includes(String(f.key)),
    }))
  );
});

export const POST = withSuperAdmin(async (req, ctx) => {
  const body = await validateBody(req, createFeatureSchema);
  if (isValidationError(body)) return body;

  const feature = await prisma.featureFlag.create({
    data: {
      key: body.key,
      name: body.name,
      description: body.description || null,
      nameTranslations: body.name_translations || null,
      descriptionTranslations: body.description_translations || null,
      isGlobal: body.is_global ?? true,
      unitPrice: body.unit_price ?? null,
    },
  });

  // Create PlanFeature links if plan_ids provided
  if (body.plan_ids && Array.isArray(body.plan_ids) && body.plan_ids.length > 0) {
    await prisma.planFeature.createMany({
      data: body.plan_ids.map((planId: string) => ({
        planId,
        featureId: feature.id,
      })),
    });
  }

  // Re-fetch with relations
  const result = await prisma.featureFlag.findUnique({
    where: { id: feature.id },
    include: {
      planFeatures: { include: { plan: true } },
    },
  });

  invalidatePublicPlans();
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "feature.create",
    targetType: "feature_flag",
    targetId: feature.id,
    metadata: { key: feature.key, name: feature.name },
    ipAddress: getClientIp(req),
  });

  return NextResponse.json(toSnakeCase(result), { status: 201 });
});
