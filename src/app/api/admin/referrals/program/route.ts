import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { withPlatformAdmin, withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { getReferralProgram, REWARD_TRIGGERS } from "@/lib/referrals";

// The referral programme (lib/referrals.ts). No .default(): an update writes
// only what it is sent.
const programSchema = z.object({
  is_active: z.boolean().optional(),
  referrer_reward_months: z.coerce.number().int().min(0).max(24).optional(),
  referee_bonus_days: z.coerce.number().int().min(0).max(365).optional(),
  reward_trigger: z.enum(REWARD_TRIGGERS).optional(),
  max_rewards_per_referrer: z.coerce.number().int().min(1).max(1000).nullable().optional(),
});

export const GET = withPlatformAdmin(async () => NextResponse.json(toSnakeCase(await getReferralProgram())));

export const PUT = withSuperAdmin(async (req, ctx) => {
  const body = await validateBody(req, programSchema);
  if (isValidationError(body)) return body;
  const data = {
    ...(body.is_active !== undefined && { isActive: body.is_active }),
    ...(body.referrer_reward_months !== undefined && { referrerRewardMonths: body.referrer_reward_months }),
    ...(body.referee_bonus_days !== undefined && { refereeBonusDays: body.referee_bonus_days }),
    ...(body.reward_trigger !== undefined && { rewardTrigger: body.reward_trigger }),
    ...(body.max_rewards_per_referrer !== undefined && { maxRewardsPerReferrer: body.max_rewards_per_referrer }),
  };
  await prisma.referralProgram.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
  });
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "referral_program.update",
    targetType: "referral_program",
    targetId: "default",
    metadata: { changes: body },
    ipAddress: getClientIp(req),
  });
  return NextResponse.json(toSnakeCase(await getReferralProgram()));
});
