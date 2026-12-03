import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiPost } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminDelete, createTestPlan } from "./admin-helpers";

/**
 * A coupon switched off after a customer asked with it: the approval dialog
 * says so and lets the admin choose, instead of dropping the discount silently.
 */

type AnyRecord = Record<string, unknown>;

test("approving a request whose coupon was switched off asks what to do", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  expect((await apiPost(page, "/api/test/verify-email")).status).toBe(200);
  const plan = await createTestPlan(page, {
    slug: `coupon-ui-${Date.now()}`,
    name: `Coupon UI ${Date.now()}`,
    monthly_price: 100_000,
    yearly_price: 1_000_000,
    currency: "DZD",
  });
  const code = `E2EUI${Date.now()}`;
  const created = await adminPost(page, "/api/admin/coupons", {
    code,
    discount_type: "percentage",
    discount_value: 20,
    currency: "DZD",
  });
  expect(created.status).toBe(201);

  const request = await apiPost(page, "/api/subscription/request", {
    plan_id: plan.body.id,
    billing_cycle: "yearly",
    request_type: "new",
    currency: "DZD",
    coupon_code: code,
  });
  expect(request.status).toBe(201);
  const coupons = (await adminGet(page, "/api/admin/coupons")).body as unknown as AnyRecord[];
  const coupon = coupons.find((c) => c.code === code)!;
  expect((await adminDelete(page, `/api/admin/coupons/${coupon.id}`)).status).toBe(204);

  await page.goto("/fr/admin/subscriptions/requests");
  await page.locator('input[name="request-search"]').fill(company);
  const row = page.locator("tr", { hasText: company });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByRole("button", { name: "Approuver" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText(code);
  await expect(dialog.getByRole("alert")).toContainText("désactivé");
  await page.screenshot({ path: "test-results/verify-coupon-disabled-approval.png" });

  // The admin honours what the customer was shown.
  await dialog.getByRole("button", { name: "Approuver avec la remise" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  const subs = (await adminGet(page, `/api/admin/subscriptions?search=${encodeURIComponent(company)}`)).body;
  const list = (Array.isArray(subs) ? subs : (subs as AnyRecord).data) as AnyRecord[];
  const sub = list.find((s) => (s.tenant as AnyRecord | undefined)?.name === company) ?? list[0];
  expect(Number(sub.discount_amount)).toBe(200_000);
});
