import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

/**
 * The referral programme.
 *
 * Every business gets a code (made on first use) and shares a link,
 * /signup?ref=CODE. A business that signs up through it is recorded as
 * referred; the programme set on the admin Referrals page decides the rest:
 *
 *   - the referred business gets `refereeBonusDays` more trial days;
 *   - the referrer gets `referrerRewardMonths` added to its subscription (or
 *     to its trial when it has none), when the referred business signs up or
 *     — the default, and the one that cannot be farmed with fake signups —
 *     when it pays its first invoice;
 *   - at most `maxRewardsPerReferrer` rewards per referrer.
 *
 * While the programme is off, referrals are still recorded but earn nothing.
 */

type Db = Prisma.TransactionClient | typeof prisma;

export const REWARD_TRIGGERS = ["signup", "first_payment"] as const;
export type RewardTrigger = (typeof REWARD_TRIGGERS)[number];

const DEFAULT_PROGRAM = {
  id: "default",
  isActive: false,
  referrerRewardMonths: 1,
  refereeBonusDays: 0,
  rewardTrigger: "first_payment",
  maxRewardsPerReferrer: null as number | null,
};

export async function getReferralProgram(db: Db = prisma) {
  return (await db.referralProgram.findUnique({ where: { id: "default" } })) ?? { ...DEFAULT_PROGRAM, updatedAt: null };
}

/** Codes are matched without regard to case or spaces, like coupons. */
export function normalizeReferralCode(code: string): string {
  return code.trim().toUpperCase();
}

function generateCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `REF-${out}`;
}

/** The business's own code, made the first time it is asked for. */
export async function ensureReferralCode(tenantId: string) {
  const existing = await prisma.referralCode.findUnique({ where: { tenantId } });
  if (existing) return existing;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await prisma.referralCode.create({ data: { tenantId, code: generateCode() } });
    } catch {
      // A code collision (or a concurrent create for this tenant): try again,
      // then read whatever won.
      const raced = await prisma.referralCode.findUnique({ where: { tenantId } });
      if (raced) return raced;
    }
  }
  throw new Error("Could not allocate a referral code");
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

/**
 * Give the referrer its reward for one referral, if one is due. Idempotent:
 * a referral already rewarded is left alone.
 */
async function rewardReferrer(tx: Prisma.TransactionClient, referralId: string): Promise<void> {
  const referral = await tx.referral.findUnique({
    where: { id: referralId },
    include: { referralCode: true },
  });
  if (!referral || referral.rewardedAt) return;
  const program = await getReferralProgram(tx);
  const now = new Date();
  if (!program.isActive || program.referrerRewardMonths <= 0) {
    await tx.referral.update({ where: { id: referralId }, data: { status: "converted", convertedAt: referral.convertedAt ?? now } });
    return;
  }
  if (program.maxRewardsPerReferrer != null) {
    const given = await tx.referral.count({
      where: { referralCodeId: referral.referralCodeId, rewardedAt: { not: null } },
    });
    if (given >= program.maxRewardsPerReferrer) {
      await tx.referral.update({
        where: { id: referralId },
        data: { status: "converted", convertedAt: referral.convertedAt ?? now, rewardNote: "cap reached" },
      });
      return;
    }
  }

  const months = program.referrerRewardMonths;
  const referrerId = referral.referralCode.tenantId;
  const active = await tx.subscription.findFirst({
    where: { tenantId: referrerId, status: "active" },
    orderBy: { createdAt: "desc" },
  });
  let note: string;
  if (active) {
    await tx.subscription.update({
      where: { id: active.id },
      data: { currentPeriodEnd: addMonths(active.currentPeriodEnd, months) },
    });
    note = `+${months} month(s) on the subscription`;
  } else {
    const tenant = await tx.tenant.findUnique({ where: { id: referrerId }, select: { trialEndsAt: true } });
    const from = tenant?.trialEndsAt && tenant.trialEndsAt > now ? tenant.trialEndsAt : now;
    await tx.tenant.update({
      where: { id: referrerId },
      data: { trialEndsAt: addMonths(from, months), ...(tenant?.trialEndsAt ? {} : { trialStartedAt: now }) },
    });
    note = `+${months} month(s) of trial`;
  }
  await tx.referral.update({
    where: { id: referralId },
    data: { status: "converted", convertedAt: referral.convertedAt ?? now, rewardedAt: now, rewardNote: note },
  });
  await tx.auditLog.create({
    data: {
      actorType: "system",
      actorId: "referrals",
      action: "referral.reward",
      targetType: "tenant",
      targetId: referrerId,
      tenantId: referrerId,
      metadata: JSON.stringify({ referralId, note }),
    },
  });
}

/**
 * Record a signup that came through a referral link, in the signup's own
 * transaction. Returns the extra trial days the new business gets.
 */
export async function recordReferralAtSignup(
  tx: Prisma.TransactionClient,
  newTenantId: string,
  rawCode: string | null | undefined
): Promise<number> {
  if (!rawCode) return 0;
  const code = await tx.referralCode.findUnique({ where: { code: normalizeReferralCode(rawCode) } });
  if (!code || !code.isActive || code.tenantId === newTenantId) return 0;
  const referral = await tx.referral.create({
    data: { referralCodeId: code.id, referredTenantId: newTenantId },
  });
  const program = await getReferralProgram(tx);
  if (program.isActive && program.rewardTrigger === "signup") await rewardReferrer(tx, referral.id);
  return program.isActive ? Math.max(0, program.refereeBonusDays) : 0;
}

/**
 * A business paid: if it came through a referral still waiting for its first
 * payment, the referrer is rewarded now. Called after an invoice is paid.
 */
export async function onTenantPaid(tenantId: string): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const referral = await tx.referral.findUnique({ where: { referredTenantId: tenantId } });
      if (!referral || referral.rewardedAt || referral.status === "converted") return;
      const program = await getReferralProgram(tx);
      if (program.rewardTrigger !== "first_payment") return;
      await rewardReferrer(tx, referral.id);
    });
  } catch (error) {
    // A reward failure never undoes a payment.
    console.error("Referral reward failed:", error);
  }
}
