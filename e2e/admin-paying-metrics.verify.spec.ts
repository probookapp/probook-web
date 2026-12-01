import { test, expect, type Page } from "@playwright/test";
import { signUp } from "./helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, createTestPlan } from "./admin-helpers";

/**
 * The admin dashboard counts money only where money is: a complimentary grant
 * (price 0) and a subscription whose invoice is still unpaid stay out of MRR and
 * the paying-customer count, and a cancelled subscription's unpaid invoice is
 * voided rather than left as a debt to chase. The test database is shared, so
 * every check is a difference against the figures read just before.
 */

type AnyRecord = Record<string, unknown>;

async function overview(page: Page) {
  const res = await adminGet(page, "/api/admin/analytics/overview");
  expect(res.status).toBe(200);
  const body = res.body as AnyRecord;
  const mrr = (body.mrr as { currency: string; amount: number }[]).find((m) => m.currency === "DZD");
  return {
    mrr: mrr?.amount ?? 0,
    paying: Number(body.paying_tenants),
    unpaid: Number((body.needs_attention as AnyRecord).unpaid_invoices),
    churned: Number(body.churned_last_30_days),
  };
}

test("paying metrics: comps, unpaid invoices and cancellations", async ({ page }) => {
  const creds = await signUp(page);
  await setupPlatformAdmin(page);
  const tenants = await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(creds.company)}`);
  const tenant = (tenants.body as unknown as AnyRecord[]).find((t) => t.name === creds.company)!;
  const planRes = await createTestPlan(page, {
    slug: `paying-${Date.now()}`,
    name: `Paying Plan ${Date.now()}`,
    monthly_price: 100000,
    yearly_price: 1200000,
    currency: "DZD",
  });
  expect(planRes.status).toBe(201);
  const plan = planRes.body as AnyRecord;

  const base = await overview(page);

  // A complimentary grant is not revenue.
  const comp = await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: plan.id,
    billing_cycle: "yearly",
    price: 0,
    create_invoice: false,
  });
  expect(comp.status).toBe(201);
  let now = await overview(page);
  console.log("[verify] after comp:", JSON.stringify(now), "base:", JSON.stringify(base));
  expect(now.mrr).toBe(base.mrr);
  expect(now.paying).toBe(base.paying);

  // Priced afterwards (an offline sale recorded without an invoice), it counts:
  // 12 000 DZD a year is 1 000 DZD a month.
  const priced = await adminPut(page, `/api/admin/subscriptions/${comp.body.id}`, {
    price_at_purchase: 1200000,
  });
  expect(priced.status).toBe(200);
  now = await overview(page);
  console.log("[verify] after pricing:", JSON.stringify(now));
  expect(now.mrr).toBe(base.mrr + 100000);
  expect(now.paying).toBe(base.paying + 1);

  // Replaced by a subscription whose invoice is unpaid: not revenue yet, and
  // the replaced row is no churn, the tenant is still subscribed.
  const next = await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: plan.id,
    billing_cycle: "monthly",
    create_invoice: true,
  });
  expect(next.status).toBe(201);
  now = await overview(page);
  console.log("[verify] after unpaid replacement:", JSON.stringify(now));
  expect(now.mrr).toBe(base.mrr);
  expect(now.paying).toBe(base.paying);
  expect(now.unpaid).toBe(base.unpaid + 1);
  expect(now.churned).toBe(base.churned);

  // Cancelled before it was paid: the invoice is void, not a debt.
  const cancel = await adminPost(page, `/api/admin/subscriptions/${next.body.id}/cancel`, {});
  expect(cancel.status).toBe(200);
  now = await overview(page);
  console.log("[verify] after cancel:", JSON.stringify(now));
  expect(now.unpaid).toBe(base.unpaid);
  const invoices = await adminGet(page, "/api/admin/subscription-invoices");
  const mine = (invoices.body as unknown as AnyRecord[]).filter((i) => i.tenant_id === tenant.id);
  expect(mine.map((i) => i.status)).toEqual(["void"]);

  // GUI: the French dashboard shows the paying-customer card and money with
  // its currency; the invoice list labels the voided invoice.
  await page.goto("/fr/admin");
  await expect(page.getByText("Clients payants")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Revenu mensuel récurrent")).toBeVisible();
  await page.screenshot({ path: "test-results/verify-admin-paying-dashboard.png", fullPage: true });
  await page.goto("/fr/admin/subscription-invoices?status=void");
  await expect(page.getByText("Annulée").first()).toBeAttached({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/verify-admin-void-invoices.png" });
});
