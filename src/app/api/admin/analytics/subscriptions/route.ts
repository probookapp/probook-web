import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withPlatformAdmin } from "@/lib/admin-api-utils";

export const GET = withPlatformAdmin(async () => {
  const subscriptions = await prisma.subscription.findMany({
    select: {
      status: true,
      plan: {
        select: {
          id: true,
          name: true,
          slug: true,
          nameTranslations: true,
        },
      },
    },
  });

  // Group by status
  const byStatus: Record<string, number> = {};
  // Group by plan and status
  const byPlan: Record<string, Record<string, number>> = {};
  // The plan names above in other languages, keyed the same way, so the
  // dashboard can show "Entreprise" to a French reader.
  const planNameTranslations: Record<string, unknown> = {};

  for (const sub of subscriptions) {
    // By status
    byStatus[sub.status] = (byStatus[sub.status] || 0) + 1;

    // By plan
    const planKey = sub.plan.name || sub.plan.slug;
    if (!byPlan[planKey]) {
      byPlan[planKey] = {};
      planNameTranslations[planKey] = sub.plan.nameTranslations ?? null;
    }
    byPlan[planKey][sub.status] = (byPlan[planKey][sub.status] || 0) + 1;
  }

  return NextResponse.json({
    by_status: byStatus,
    by_plan: byPlan,
    plan_name_translations: planNameTranslations,
  });
});
