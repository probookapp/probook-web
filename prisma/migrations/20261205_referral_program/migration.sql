-- A referral programme set from the admin, and the reward each referral earned.
ALTER TABLE "referrals" ADD COLUMN "rewarded_at" TIMESTAMP(3);
ALTER TABLE "referrals" ADD COLUMN "reward_note" TEXT;

CREATE TABLE "referral_programs" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "referrer_reward_months" INTEGER NOT NULL DEFAULT 1,
    "referee_bonus_days" INTEGER NOT NULL DEFAULT 0,
    "reward_trigger" TEXT NOT NULL DEFAULT 'first_payment',
    "max_rewards_per_referrer" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_programs_pkey" PRIMARY KEY ("id")
);
