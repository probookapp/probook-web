import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { toSnakeCase, withAuth } from "@/lib/api-utils";
import { ensureReferralCode, getReferralProgram } from "@/lib/referrals";

// The business's own referral link and the businesses it brought in. For its
// administrators; only while the programme is on.
export const GET = withAuth(async (_req: NextRequest, ctx) => {
  if (ctx.session.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const program = await getReferralProgram();
  if (!program.isActive) return NextResponse.json({ active: false });

  const code = await ensureReferralCode(ctx.tenantId);
  const referrals = await prisma.referral.findMany({
    where: { referralCodeId: code.id },
    orderBy: { createdAt: "desc" },
    select: { referredTenantId: true, status: true, rewardedAt: true, rewardNote: true, createdAt: true },
  });
  // Names of the referred businesses: no FK (see the schema), one lookup.
  const tenants = await prisma.tenant.findMany({
    where: { id: { in: referrals.map((r) => r.referredTenantId) } },
    select: { id: true, name: true },
  });
  const names = new Map(tenants.map((t) => [t.id, t.name]));

  return NextResponse.json(
    toSnakeCase({
      active: true,
      code: code.isActive ? code.code : null,
      program: {
        referrerRewardMonths: program.referrerRewardMonths,
        refereeBonusDays: program.refereeBonusDays,
        rewardTrigger: program.rewardTrigger,
        maxRewardsPerReferrer: program.maxRewardsPerReferrer,
      },
      referrals: referrals.map((r) => ({
        name: names.get(r.referredTenantId) ?? null,
        status: r.status,
        rewarded: Boolean(r.rewardedAt),
        createdAt: r.createdAt,
      })),
    })
  );
});
