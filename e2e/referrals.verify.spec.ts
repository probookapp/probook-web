import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, createTestPlan } from "./admin-helpers";

/**
 * The referral programme end to end: the admin sets it, a business shares its
 * link, another signs up through it (extra trial days) and pays (the referrer
 * gets its free month). The programme is one shared row on the test database:
 * it is switched back off at the end so other suites see no referral section.
 */

type AnyRecord = Record<string, unknown>;
const DAY = 24 * 60 * 60 * 1000;

test("a referral link brings trial days to the new business and a free month to the referrer", async ({ page, browser }) => {
  const referrer = await signUp(page);
  await setupPlatformAdmin(page);
  const program = await adminPut(page, "/api/admin/referrals/program", {
    is_active: true,
    referrer_reward_months: 1,
    referee_bonus_days: 5,
    reward_trigger: "first_payment",
    max_rewards_per_referrer: null,
  });
  expect(program.status).toBe(200);

  try {
    const me = (await apiGet(page, "/api/referrals/me")).body as AnyRecord;
    expect(me.active).toBe(true);
    const code = String(me.code);
    expect(code).toMatch(/^REF-/);

    // The referrer's settings show the link to share.
    await page.goto("/fr/settings");
    await expect(page.locator('input[name="referral-link"]')).toHaveValue(new RegExp(`signup\\?ref=${code}$`), {
      timeout: 30_000,
    });

    // Another business lands on the home page through the link, then signs
    // up from there: the code is remembered (lower case: codes ignore it).
    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto(`/en?ref=${code.toLowerCase()}`);
    await other.waitForLoadState("networkidle");
    const referred = await signUp(other);
    await context.close();

    const tenants = (await adminGet(page, "/api/admin/tenants")).body as unknown as AnyRecord[];
    const referredTenant = tenants.find((t) => t.name === referred.company)!;
    const referrerTenant = tenants.find((t) => t.name === referrer.company)!;
    // 10 trial days + 5 from the programme.
    const trialDays = (new Date(String(referredTenant.trial_ends_at)).getTime() - Date.now()) / DAY;
    expect(trialDays).toBeGreaterThan(14);
    expect(trialDays).toBeLessThan(16);

    // Signed up, not paid yet: no reward.
    let mine = (await apiGet(page, "/api/referrals/me")).body as AnyRecord;
    expect((mine.referrals as AnyRecord[]).map((r) => [r.name, r.rewarded])).toEqual([[referred.company, false]]);
    const before = new Date(String(referrerTenant.trial_ends_at)).getTime();

    // The referred business pays its first invoice: the referrer gets a month.
    const plan = await createTestPlan(page, {
      slug: `ref-plan-${Date.now()}`,
      name: `Ref Plan ${Date.now()}`,
      monthly_price: 200_000,
      yearly_price: 1_600_000,
      currency: "DZD",
    });
    const sub = await adminPost(page, "/api/admin/subscriptions", {
      tenant_id: referredTenant.id,
      plan_id: plan.body.id,
      billing_cycle: "yearly",
    });
    const paid = await adminPost(page, "/api/admin/subscription-invoices", {
      subscription_id: sub.body.id,
      amount: 1_600_000,
      status: "paid",
      payment_method: "bank_transfer",
    });
    expect(paid.status).toBe(201);

    mine = (await apiGet(page, "/api/referrals/me")).body as AnyRecord;
    expect((mine.referrals as AnyRecord[])[0].rewarded).toBe(true);
    const after = (await adminGet(page, `/api/admin/tenants/${referrerTenant.id}`)).body as AnyRecord;
    const gained = (new Date(String(after.trial_ends_at)).getTime() - before) / DAY;
    expect(gained).toBeGreaterThan(27);
    expect(gained).toBeLessThan(32);

    // A second payment rewards nothing more.
    await adminPost(page, "/api/admin/subscription-invoices", {
      subscription_id: sub.body.id,
      amount: 1_600_000,
      status: "paid",
      payment_method: "bank_transfer",
    });
    const again = (await adminGet(page, `/api/admin/tenants/${referrerTenant.id}`)).body as AnyRecord;
    expect(again.trial_ends_at).toBe(after.trial_ends_at);

    // The admin page shows the referral as converted.
    const codes = (await adminGet(page, "/api/admin/referrals")).body as unknown as AnyRecord[];
    const row = codes.find((c) => c.code === code)!;
    expect(row.referrals_count).toBe(1);
    expect(row.converted_count).toBe(1);
  } finally {
    await adminPut(page, "/api/admin/referrals/program", { is_active: false });
  }
});
