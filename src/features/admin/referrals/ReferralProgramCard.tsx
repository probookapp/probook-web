"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, CardContent, Input, Modal, Select } from "@/components/ui";
import { adminReferralsApi } from "@/lib/admin-api";
import { useSuperAdminOnly } from "@/features/admin/hooks/useSuperAdmin";

type Program = {
  is_active: boolean;
  referrer_reward_months: number;
  referee_bonus_days: number;
  reward_trigger: "signup" | "first_payment";
  max_rewards_per_referrer: number | null;
};

/**
 * The referral programme, set here and read by the signup and payment paths
 * (lib/referrals.ts). Off by default: links still record referrals while off,
 * without rewards.
 *
 * A one-line summary on the page, the form in a dialog: set once and rarely
 * touched, it used to push the referral list below a phone's first screen.
 */
export function ReferralProgramCard() {
  const { t } = useTranslation("admin");
  const superOnly = useSuperAdminOnly();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["admin-referral-program"],
    queryFn: () => adminReferralsApi.getProgram() as Promise<Program>,
  });
  const [edits, setEdits] = useState<Partial<Program>>({});
  const [open, setOpen] = useState(false);
  const p: Partial<Program> = { ...(data ?? {}), ...edits };
  const save = useMutation({
    mutationFn: (input: Partial<Program>) => adminReferralsApi.updateProgram(input),
    onSuccess: (fresh) => {
      queryClient.setQueryData(["admin-referral-program"], fresh);
      setEdits({});
      setOpen(false);
    },
  });
  const set = <K extends keyof Program>(k: K, v: Program[K]) => setEdits((e) => ({ ...e, [k]: v }));

  const submit = async () => {
    try {
      await save.mutateAsync({
        is_active: Boolean(p.is_active),
        referrer_reward_months: Number(p.referrer_reward_months ?? 0),
        referee_bonus_days: Number(p.referee_bonus_days ?? 0),
        reward_trigger: p.reward_trigger ?? "first_payment",
        max_rewards_per_referrer: p.max_rewards_per_referrer ? Number(p.max_rewards_per_referrer) : null,
      });
    } catch {
      // The admin error toast already says why.
    }
  };

  const close = () => {
    setEdits({});
    setOpen(false);
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900 dark:text-gray-100">{t("referrals.program.title")}</span>
            <Badge variant={data?.is_active ? "success" : "default"}>
              {data?.is_active ? t("referrals.program.on") : t("referrals.program.off")}
            </Badge>
          </div>
          {data && (
            <p className="text-sm text-gray-500 dark:text-gray-400 wrap-anywhere">
              {t("referrals.program.summary", {
                months: data.referrer_reward_months,
                days: data.referee_bonus_days,
                trigger:
                  data.reward_trigger === "signup"
                    ? t("referrals.program.triggerSignup")
                    : t("referrals.program.triggerPayment"),
              })}
            </p>
          )}
        </div>
        <Button variant="secondary" onClick={() => setOpen(true)} className="shrink-0 max-sm:w-full">
          {t("referrals.program.edit")}
        </Button>
      </CardContent>
      <Modal isOpen={open} onClose={close} title={t("referrals.program.title")} size="md">
      <div className="space-y-4">
        <p className="text-sm text-gray-500 dark:text-gray-400">{t("referrals.program.help")}</p>
        <label className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-200">
          <input
            type="checkbox"
            name="referral-program-active"
            checked={Boolean(p.is_active)}
            onChange={(e) => set("is_active", e.target.checked)}
            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
          />
          {t("referrals.program.active")}
        </label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            name="referral-reward-months"
            type="number"
            min="0"
            max="24"
            label={t("referrals.program.referrerMonths")}
            value={String(p.referrer_reward_months ?? "")}
            onChange={(e) => set("referrer_reward_months", Number(e.target.value))}
          />
          <Input
            name="referral-bonus-days"
            type="number"
            min="0"
            max="365"
            label={t("referrals.program.refereeDays")}
            value={String(p.referee_bonus_days ?? "")}
            onChange={(e) => set("referee_bonus_days", Number(e.target.value))}
          />
          <Select
            name="referral-trigger"
            label={t("referrals.program.trigger")}
            value={p.reward_trigger ?? "first_payment"}
            onChange={(e) => set("reward_trigger", e.target.value as Program["reward_trigger"])}
            options={[
              { value: "first_payment", label: t("referrals.program.triggerPayment") },
              { value: "signup", label: t("referrals.program.triggerSignup") },
            ]}
          />
          <Input
            name="referral-max"
            type="number"
            min="1"
            label={t("referrals.program.max")}
            placeholder={t("referrals.program.noLimit")}
            value={p.max_rewards_per_referrer == null ? "" : String(p.max_rewards_per_referrer)}
            onChange={(e) =>
              set("max_rewards_per_referrer", e.target.value === "" ? null : Number(e.target.value))
            }
          />
        </div>
        {p.reward_trigger === "signup" && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{t("referrals.program.signupWarning")}</p>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={close}>
            {t("referrals.cancel")}
          </Button>
          <Button onClick={submit} isLoading={save.isPending} {...superOnly.button}>
            {t("referrals.program.save")}
          </Button>
        </div>
      </div>
      </Modal>
    </Card>
  );
}
