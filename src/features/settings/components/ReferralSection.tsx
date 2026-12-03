"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, Gift } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { useLocale } from "@/lib/navigation";

type Me =
  | { active: false }
  | {
      active: true;
      code: string | null;
      program: {
        referrer_reward_months: number;
        referee_bonus_days: number;
        reward_trigger: "signup" | "first_payment";
        max_rewards_per_referrer: number | null;
      };
      referrals: { name: string | null; status: string; rewarded: boolean; created_at: string }[];
    };

/**
 * The business's referral link and the businesses it brought in. Shown only
 * while the programme is on (set by Probook on its admin Referrals page).
 */
export function ReferralSection() {
  const { t } = useTranslation("settings");
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const { data } = useQuery({
    queryKey: ["my-referrals"],
    queryFn: async (): Promise<Me> => {
      const res = await fetch("/api/referrals/me", { credentials: "include" });
      if (!res.ok) return { active: false };
      return res.json();
    },
  });
  if (!data?.active || !data.code) return null;

  const link = `${window.location.origin}/${locale}/signup?ref=${encodeURIComponent(data.code)}`;
  const { program } = data;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused: the link stays selectable on screen.
    }
  };

  return (
    <Card id="referral">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Gift className="h-5 w-5" />
          {t("referral.title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {t(program.reward_trigger === "signup" ? "referral.offerSignup" : "referral.offerPayment", {
            months: program.referrer_reward_months,
          })}
          {program.referee_bonus_days > 0 ? ` ${t("referral.refereeBonus", { days: program.referee_bonus_days })}` : ""}
          {program.max_rewards_per_referrer ? ` ${t("referral.max", { count: program.max_rewards_per_referrer })}` : ""}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            readOnly
            name="referral-link"
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 font-mono text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
          />
          <Button variant="secondary" onClick={copy}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? t("referral.copied") : t("referral.copy")}
          </Button>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-gray-800 dark:text-gray-200">
            {t("referral.yours", { count: data.referrals.length })}
          </p>
          {data.referrals.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t("referral.none")}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {data.referrals.map((r, i) => (
                <li key={i} className="flex items-center justify-between py-2 text-sm">
                  <span className="text-gray-800 dark:text-gray-200">{r.name ?? "-"}</span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {formatDate(r.created_at)} ·{" "}
                    {r.rewarded
                      ? t("referral.rewarded")
                      : r.status === "converted"
                        ? t("referral.converted")
                        : t("referral.pending")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
