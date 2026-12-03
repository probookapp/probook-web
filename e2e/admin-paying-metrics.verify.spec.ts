import { test, expect, type Page } from "@playwright/test";
import { signUp } from "./helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, adminDelete, createTestPlan } from "./admin-helpers";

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

test("complimentary subscriptions carry no invoice; never-owed invoices can be deleted", async ({ page }) => {
  const creds = await signUp(page);
  await setupPlatformAdmin(page);
  const tenants = await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(creds.company)}`);
  const tenant = (tenants.body as unknown as AnyRecord[]).find((t) => t.name === creds.company)!;
  const planRes = await createTestPlan(page, {
    slug: `comp-${Date.now()}`,
    name: `Comp Plan ${Date.now()}`,
    monthly_price: 100000,
    yearly_price: 1200000,
    currency: "DZD",
  });
  const plan = planRes.body as AnyRecord;
  const invoicesOf = async () =>
    ((await adminGet(page, "/api/admin/subscription-invoices")).body as unknown as AnyRecord[]).filter(
      (i) => i.tenant_id === tenant.id
    );

  // Offered with the invoice box ticked: still no invoice.
  const comp = await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: plan.id,
    billing_cycle: "yearly",
    price: 0,
    create_invoice: true,
  });
  expect(comp.status).toBe(201);
  expect(await invoicesOf()).toHaveLength(0);

  // A billed subscription made complimentary loses its unpaid invoice.
  const billed = await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: plan.id,
    billing_cycle: "yearly",
    create_invoice: true,
  });
  expect(await invoicesOf()).toHaveLength(1);
  await adminPut(page, `/api/admin/subscriptions/${billed.body.id}`, { price_at_purchase: 0 });
  expect(await invoicesOf()).toHaveLength(0);

  // A paid invoice with a past payment date lands in that month; it cannot be
  // deleted, while an unpaid one can.
  await adminPut(page, `/api/admin/subscriptions/${billed.body.id}`, { price_at_purchase: 1200000 });
  const future = await adminPost(page, "/api/admin/subscription-invoices", {
    subscription_id: billed.body.id,
    amount: 1200000,
    status: "paid",
    paid_at: "2999-01-01",
  });
  expect(future.status).toBe(400);
  const paid = await adminPost(page, "/api/admin/subscription-invoices", {
    subscription_id: billed.body.id,
    amount: 1200000,
    status: "paid",
    paid_at: "2026-09-13",
    payment_method: "bank_transfer",
  });
  expect(paid.status).toBe(201);
  expect(String(paid.body.paid_at)).toContain("2026-09-13");
  expect(paid.body.payment_method).toBe("bank_transfer");
  const revenue = await adminGet(page, "/api/admin/analytics/revenue?startDate=2026-09-01&endDate=2026-09-30");
  const september = (revenue.body as unknown as { month: string; revenue: Record<string, number> }[]).find(
    (r) => r.month === "2026-09"
  );
  expect(september?.revenue.DZD ?? 0).toBeGreaterThanOrEqual(1200000);
  expect((await adminDelete(page, `/api/admin/subscription-invoices/${paid.body.id}`)).status).toBe(409);

  // How and when it was paid can be corrected while it is not issued; once
  // issued (the shared billing settings decide whether it was) it is frozen.
  const corrected = await adminPut(page, `/api/admin/subscription-invoices/${paid.body.id}`, {
    payment_method: "cash",
    paid_at: "2026-09-14",
  });
  if (paid.body.legal_number) {
    expect(corrected.status).toBe(409);
  } else {
    expect(corrected.status).toBe(200);
    expect(corrected.body.payment_method).toBe("cash");
    expect(String(corrected.body.paid_at)).toContain("2026-09-14");
  }

  const unpaid = await adminPost(page, "/api/admin/subscription-invoices", {
    subscription_id: billed.body.id,
    amount: 1200000,
  });
  expect((await adminDelete(page, `/api/admin/subscription-invoices/${unpaid.body.id}`)).status).toBe(204);
  expect((await invoicesOf()).map((i) => i.status)).toEqual(["paid"]);
});

test("GUI: the dashboard shows new figures right after a change, never the old ones", async ({ page }) => {
  const creds = await signUp(page);
  await setupPlatformAdmin(page);
  const tenants = await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(creds.company)}`);
  const tenant = (tenants.body as unknown as AnyRecord[]).find((t) => t.name === creds.company)!;
  const planRes = await createTestPlan(page, {
    slug: `live-${Date.now()}`,
    name: `Live Plan ${Date.now()}`,
    monthly_price: 100000,
    yearly_price: 1200000,
    currency: "DZD",
  });
  await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: (planRes.body as AnyRecord).id,
    billing_cycle: "yearly",
    price: 0,
  });

  const payingCard = () => page.locator("a", { hasText: "Clients payants" }).locator("p").nth(1);
  await page.goto("/fr/admin");
  await expect(payingCard()).toBeVisible({ timeout: 30_000 });
  const before = Number(await payingCard().innerText());

  // Price the comp from the subscriptions page, then go back through the menu
  // (a client-side navigation, where the cached figures used to show first).
  await page.getByRole("link", { name: "Abonnements", exact: true }).click();
  await page.getByRole("row", { name: new RegExp(creds.company) }).click();
  await page.locator('input[name="edit-price"]').fill("12000");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator('input[name="edit-price"]')).toBeHidden();
  await page.getByRole("link", { name: "Tableau de bord", exact: true }).click();
  await expect(payingCard()).toBeVisible({ timeout: 30_000 });
  // Read at once: the first figure painted must already be the new one.
  expect(Number(await payingCard().innerText())).toBe(before + 1);
});

test("GUI: the plans page states the signup trial, the system page has no uptime", async ({ page }) => {
  await signUp(page);
  await setupPlatformAdmin(page);
  await page.goto("/fr/admin/plans");
  await expect(page.getByText(/Essai gratuit : 10 jours à l'inscription/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Jours d'essai")).toHaveCount(0);
  await page.screenshot({ path: "test-results/verify-admin-plans-trial.png" });

  await page.goto("/fr/admin/system");
  await expect(page.getByText("Connexion à la base de données")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Temps de fonctionnement")).toHaveCount(0);
  await expect(page.getByText("Instance démarrée depuis")).toHaveCount(0);
  await page.screenshot({ path: "test-results/verify-admin-system.png" });
});
