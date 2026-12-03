import { test, expect, type Page } from "@playwright/test";
import { signUp } from "./helpers";
import { apiPost } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, adminDelete, createTestPlan } from "./admin-helpers";

/**
 * A coupon, from the code typed on the subscription screen to the price billed.
 *
 * Nothing covered this, and it showed: the screen never sent the offer the
 * coupon was checked against, so every code was refused; the check never
 * returned the code, so an accepted one would have been dropped from the
 * request; and a fixed amount was subtracted in whatever currency it was
 * written in, from a price in whatever currency the offer was quoted in.
 *
 * These hold the three places that read a coupon — the check, the screen's
 * arithmetic (same rules, lib/plan-pricing) and the approval — to one figure.
 */

type AnyRecord = Record<string, unknown>;

const RATE_CODE = "XTS"; // test-only, as in currency-rates.spec.ts

async function setRate(page: Page, perDzd: number, roundTo: number) {
  const res = await adminPut(page, "/api/admin/currency-rates", {
    code: RATE_CODE,
    per_dzd: perDzd,
    round_to: roundTo,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
}

async function dropRate(page: Page) {
  await page.evaluate(async (code) => {
    await fetch(`/api/admin/currency-rates?code=${code}`, {
      method: "DELETE",
      credentials: "include",
    });
  }, RATE_CODE);
}

/** A fresh tenant allowed to subscribe, a platform admin, and a 10 000 DZD/year offer. */
async function setup(page: Page) {
  await signUp(page);
  await setupPlatformAdmin(page);
  const verified = await apiPost(page, "/api/test/verify-email");
  expect(verified.status).toBe(200);

  const plan = await createTestPlan(page, {
    slug: `coupon-plan-${Date.now()}`,
    name: `Coupon Plan ${Date.now()}`,
    monthly_price: 100_000,
    yearly_price: 1_000_000,
    currency: "DZD",
  });
  expect(plan.status).toBe(201);
  return plan.body.id as string;
}

async function createCoupon(page: Page, body: AnyRecord) {
  const code = `E2E${Date.now()}`;
  const res = await adminPost(page, "/api/admin/coupons", { code, ...body });
  expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(201);
  return code;
}

/** Request the offer with the coupon, approve it, and return the subscription billed. */
async function subscribe(page: Page, planId: string, currency: string, couponCode: string) {
  const request = await apiPost(page, "/api/subscription/request", {
    plan_id: planId,
    billing_cycle: "yearly",
    request_type: "new",
    currency,
    coupon_code: couponCode,
  });
  expect(request.status, JSON.stringify(request.body).slice(0, 200)).toBe(201);

  const approved = await adminPost(
    page,
    `/api/admin/subscription-requests/${request.body.id as string}/approve`
  );
  expect(approved.status).toBe(200);
  return approved.body.subscription as AnyRecord;
}

/** A request carrying a code that cannot apply to it is refused on the spot. */
async function expectRefused(page: Page, planId: string, couponCode: string) {
  const res = await apiPost(page, "/api/subscription/request", {
    plan_id: planId,
    billing_cycle: "yearly",
    request_type: "new",
    currency: "DZD",
    coupon_code: couponCode,
  });
  expect(res.status).toBe(400);
  expect(res.body.code).toBe("COUPON_INVALID");
}

test.describe("coupons", () => {
  test("a fixed coupon in dinars is checked and billed in dinars", async ({ page }) => {
    const planId = await setup(page);
    const code = await createCoupon(page, {
      discount_type: "fixed",
      discount_value: 50_000,
      currency: "DZD",
    });

    const check = await apiPost(page, "/api/subscription/validate-coupon", {
      code,
      plan_id: planId,
      billing_cycle: "yearly",
      currency: "DZD",
    });
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({
      valid: true,
      code,
      currency: "DZD",
      discount_value: 50_000,
      discount_amount: 50_000,
      eligible_plan_ids: null,
    });

    const subscription = await subscribe(page, planId, "DZD", code);
    expect(subscription.price_at_purchase).toBe(950_000);
    expect(subscription.discount_amount).toBe(50_000);
    expect(subscription.currency).toBe("DZD");
  });

  test("a fixed coupon in dinars is converted for an offer quoted by rate", async ({ page }) => {
    const planId = await setup(page);
    try {
      // 1 DZD = 0.01 XTS, prices on whole units: 10 000 DZD/year → 100 XTS.
      await setRate(page, 0.01, 100);
      const code = await createCoupon(page, {
        discount_type: "fixed",
        discount_value: 50_000,
        currency: "DZD",
      });

      const check = await apiPost(page, "/api/subscription/validate-coupon", {
        code,
        plan_id: planId,
        billing_cycle: "yearly",
        currency: RATE_CODE,
      });
      // 500 DZD → 5 XTS: the discount, in the currency it is taken from.
      expect(check.body).toMatchObject({
        valid: true,
        currency: RATE_CODE,
        discount_value: 500,
        discount_amount: 500,
      });

      // Billed as quoted — in XTS, by the rate — not in the catalogue's dinars.
      const subscription = await subscribe(page, planId, RATE_CODE, code);
      expect(subscription.currency).toBe(RATE_CODE);
      expect(subscription.price_at_purchase).toBe(9_500);
      expect(subscription.discount_amount).toBe(500);
    } finally {
      await dropRate(page);
    }
  });

  test("a fixed amount the billing currency cannot express is refused", async ({ page }) => {
    const planId = await setup(page);
    const code = await createCoupon(page, {
      discount_type: "fixed",
      discount_value: 10_000,
      currency: "MAD",
    });

    const check = await apiPost(page, "/api/subscription/validate-coupon", {
      code,
      plan_id: planId,
      billing_cycle: "yearly",
      currency: "DZD",
    });
    expect(check.body.valid).toBe(false);

    // And if the code is sent anyway, the request is refused: dirhams are
    // not taken off dinars, and not dropped silently at approval either.
    await expectRefused(page, planId, code);
  });

  test("a coupon kept to one offer says which, and is not taken off another", async ({ page }) => {
    const otherPlanId = await setup(page);
    const covered = await createTestPlan(page, {
      slug: `coupon-covered-${Date.now()}`,
      name: `Coupon Covered ${Date.now()}`,
      monthly_price: 200_000,
      yearly_price: 2_000_000,
      currency: "DZD",
    });
    const coveredId = covered.body.id as string;
    const code = await createCoupon(page, {
      discount_type: "percentage",
      discount_value: 10,
      plan_ids: [coveredId],
    });

    // Asked about the other offer: a good code, which names the offer it covers
    // instead of being called invalid.
    const elsewhere = await apiPost(page, "/api/subscription/validate-coupon", {
      code,
      plan_id: otherPlanId,
      billing_cycle: "yearly",
    });
    expect(elsewhere.body).toMatchObject({
      valid: true,
      eligible_plan_ids: [coveredId],
      discount_amount: null,
    });

    const onIt = await apiPost(page, "/api/subscription/validate-coupon", {
      code,
      plan_id: coveredId,
      billing_cycle: "yearly",
    });
    expect(onIt.body).toMatchObject({ valid: true, discount_amount: 200_000 });

    // Sent with the other offer anyway, the request is refused rather than
    // billed at full price with the code quietly dropped.
    await expectRefused(page, otherPlanId, code);
  });

  test("a percentage is taken off the chosen cycle's price", async ({ page }) => {
    const planId = await setup(page);
    const code = await createCoupon(page, {
      discount_type: "percentage",
      discount_value: 15,
    });

    const check = await apiPost(page, "/api/subscription/validate-coupon", {
      code,
      plan_id: planId,
      billing_cycle: "monthly",
    });
    expect(check.body).toMatchObject({ valid: true, discount_value: 15, discount_amount: 15_000 });
  });

  test("a code matches whatever its case; one that cannot apply is refused at the request", async ({ page }) => {
    const planId = await setup(page);
    const code = await createCoupon(page, { discount_type: "percentage", discount_value: 10, currency: "DZD" });

    // Typed in lower case with spaces, it is the same code.
    const check = await apiPost(page, "/api/subscription/validate-coupon", {
      code: `  ${code.toLowerCase()} `,
      plan_id: planId,
      billing_cycle: "yearly",
      currency: "DZD",
    });
    expect(check.body).toMatchObject({ valid: true, code });

    // An unknown code is refused while the customer is on the screen, not
    // dropped at approval.
    const bad = await apiPost(page, "/api/subscription/request", {
      plan_id: planId,
      billing_cycle: "yearly",
      request_type: "new",
      currency: "DZD",
      coupon_code: "NOPE-" + Date.now(),
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("COUPON_INVALID");

    // Requested in lower case, billed with the discount.
    const subscription = await subscribe(page, planId, "DZD", code.toLowerCase());
    expect(Number(subscription.discount_amount)).toBe(100_000);
  });

  test("the discount is frozen at the request; a coupon switched off since is the admin's call", async ({ page }) => {
    const planId = await setup(page);
    const code = await createCoupon(page, { discount_type: "percentage", discount_value: 10, currency: "DZD", max_uses: 1 });
    const couponOf = async () =>
      ((await adminGet(page, "/api/admin/coupons")).body as unknown as AnyRecord[]).find((c) => c.code === code)!;
    const request = async () => {
      const res = await apiPost(page, "/api/subscription/request", {
        plan_id: planId,
        billing_cycle: "yearly",
        request_type: "new",
        currency: "DZD",
        coupon_code: code,
      });
      expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(201);
      return String(res.body.id);
    };

    // The request reserves the only use: the code is spent for anyone else.
    const first = await request();
    expect((await couponOf()).current_uses).toBe(1);
    // Rejected: the use goes back.
    expect((await adminPost(page, `/api/admin/subscription-requests/${first}/reject`, {})).status).toBe(200);
    expect((await couponOf()).current_uses).toBe(0);

    // Requested at 10 %, then the coupon is changed to 50 %: the customer
    // gets what the screen showed, not the new figure.
    const second = await request();
    const coupon = await couponOf();
    expect((await adminPut(page, `/api/admin/coupons/${coupon.id}`, { discount_value: 50 })).status).toBe(200);
    const approved = await adminPost(page, `/api/admin/subscription-requests/${second}/approve`);
    expect(approved.status).toBe(200);
    expect(Number((approved.body.subscription as AnyRecord).discount_amount)).toBe(100_000);
    // Redeemed once, at the request, not again at approval.
    expect((await couponOf()).current_uses).toBe(1);

    // Switched off after a request: the approval stops and asks.
    expect((await adminPut(page, `/api/admin/coupons/${coupon.id}`, { max_uses: 5 })).status).toBe(200);
    const third = await request();
    expect((await adminDelete(page, `/api/admin/coupons/${coupon.id}`)).status).toBe(204);
    const asked = await adminPost(page, `/api/admin/subscription-requests/${third}/approve`);
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ code: "COUPON_DISABLED", coupon_code: code });
    // Billed without it: full price, and the reserved use goes back.
    const dropped = await adminPost(page, `/api/admin/subscription-requests/${third}/approve`, { coupon_decision: "drop" });
    expect(dropped.status).toBe(200);
    expect(Number((dropped.body.subscription as AnyRecord).discount_amount)).toBe(0);
    expect(Number((dropped.body.subscription as AnyRecord).price_at_purchase)).toBe(1_000_000);
    expect((await couponOf()).current_uses).toBe(1);
    // Approving twice is refused, not a second subscription.
    expect((await adminPost(page, `/api/admin/subscription-requests/${third}/approve`, { coupon_decision: "apply" })).status).toBe(400);
  });

  test("a percentage coupon edited alone past 100 % is refused", async ({ page }) => {
    await setup(page);
    const code = await createCoupon(page, { discount_type: "percentage", discount_value: 10, currency: "DZD" });
    const list = (await adminGet(page, "/api/admin/coupons")).body as unknown as AnyRecord[];
    const coupon = list.find((c) => c.code === code)!;
    const res = await adminPut(page, `/api/admin/coupons/${coupon.id}`, { discount_value: 150 });
    expect(res.status).toBe(400);
  });
});
